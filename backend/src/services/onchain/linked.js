/**
 * A person's own wallet (Phantom, MetaMask and so on), linked with one approval.
 *
 * Wallets like these never let an app sign by itself. What they do allow is a
 * spending allowance: the person signs once, and the chain then lets their
 * trading wallet draw USDC from it, up to an amount they chose. The money stays
 * where it is until a trade needs it.
 *
 * Nobody has to prove they own the wallet: an allowance for this trading wallet
 * can only exist because the owner signed it.
 */
import { decryptSecret, editSettings, encryptSecret, getSettings } from "../../store.js";
import { CHAINS, chainOf, fromRaw, isEvmAddress, isSolanaAddress, sameAddress, toRaw } from "./chains.js";
import { allowance, base58Bytes, nativeBalance, rpc, tokenAccount, tokenBalance, transferFromData, waitForTx } from "./net.js";
import { TOKEN_PROGRAM } from "./policy.js";
import { sendEvm, signSolana } from "./privy.js";
import { readTransaction } from "./swap.js";
import { walletFor } from "./wallet.js";

/** Low on purpose: this is the most anyone could lose by approving a link somebody else sent them. */
export const CAP = { min: 5, max: 5000 };
const LINK_MINUTES = 15;
const TYPE = "wallet-link";
/** Opening an account for USDC on Solana costs this much SOL, once. */
const SOL_ACCOUNT = 2_100_000n;

export const linkedOn = (settings, chain) => (settings?.linked_wallets ?? []).find((l) => l.chain === chain) ?? null;
const validAddress = (chain, a) => (CHAINS[chain].kind === "solana" ? isSolanaAddress(a) : isEvmAddress(a));

/** A short-lived pass for the page that opens inside the other wallet, where nobody is signed in to this app. */
export async function startLink(deviceId, { chain, cap_usd }) {
  if (!chainOf(chain)) return { status: 400, error: "Choose one of the networks listed." };
  const settings = await getSettings(deviceId);
  const removing = cap_usd === 0;
  if (!removing && !(typeof cap_usd === "number" && cap_usd >= CAP.min && cap_usd <= CAP.max)) return { status: 400, error: `Choose an amount from $${CAP.min} to $${CAP.max.toLocaleString("en-US")}.` };
  const spender = walletFor(settings, chain)?.address;
  if (!spender) return { status: 409, error: "Create and connect your trading wallet first. Your own wallet is linked to it." };
  if (removing && !linkedOn(settings, chain)) return { status: 404, error: "No wallet is linked on that network." };
  // Encrypted, because it travels in a web address and names the account.
  const pass = { device: deviceId, chain, cap: cap_usd, spender, until: Date.now() + LINK_MINUTES * 60_000 };
  return { token: encryptSecret(JSON.stringify(pass), TYPE).replaceAll(":", "."), minutes: LINK_MINUTES };
}

function readPass(token) {
  try {
    const t = JSON.parse(decryptSecret(String(token ?? "").replaceAll(".", ":"), TYPE));
    return t?.until > Date.now() ? t : null;
  } catch {
    return null;
  }
}
const EXPIRED = { status: 401, error: "This link has run out. Go back to Beast Trader and start again." };

/** What `owner` has on this chain, and how much of it the trading wallet may draw. In base units. */
export async function readAllowance(chain, owner, spender) {
  const c = CHAINS[chain];
  if (c.kind === "evm") {
    const [balance, allowed] = await Promise.all([tokenBalance(chain, c.usdc, owner), allowance(chain, c.usdc, owner, spender)]);
    return { balance, allowed, usable: balance < allowed ? balance : allowed, account: true };
  }
  const r = await rpc(chain, "getAccountInfo", [tokenAccount(owner, c.usdc), { encoding: "jsonParsed", commitment: "confirmed" }]);
  const info = r?.value?.data?.parsed?.info;
  const balance = BigInt(info?.tokenAmount?.amount ?? 0);
  const allowed = info?.delegate === spender ? BigInt(info.delegatedAmount?.amount ?? 0) : 0n;
  return { balance, allowed, usable: balance < allowed ? balance : allowed, account: Boolean(info) };
}

/** Everything the page needs to write the approval. `owner` is known once the wallet has connected. */
export async function prepareLink(token, owner) {
  const t = readPass(token);
  if (!t) return EXPIRED;
  const c = CHAINS[t.chain];
  const about = { chain: { key: t.chain, label: c.label, kind: c.kind, id: c.id ?? null, native: c.native, nativeDecimals: c.nativeDecimals, usdc: c.usdc, usdcDecimals: c.usdcDecimals, rpc: c.rpc[0], tx: c.tx }, spender: t.spender, cap_usd: t.cap };
  if (owner === undefined) return about;
  if (!validAddress(t.chain, owner)) return { status: 400, error: `That wallet has no ${c.label} address. Switch it to ${c.label} and try again.` };
  if (sameAddress(t.chain, owner, t.spender)) return { status: 400, error: "That is your trading wallet itself. Connect the wallet where you keep your money." };
  const [mine, gas, own, opened, latest] = await Promise.all([
    readAllowance(t.chain, owner, t.spender),
    nativeBalance(t.chain, t.spender),
    nativeBalance(t.chain, owner),
    c.kind === "solana" ? rpc("solana", "getAccountInfo", [tokenAccount(t.spender, c.usdc), { encoding: "jsonParsed", commitment: "confirmed" }]).then((r) => Boolean(r?.value)) : true,
    c.kind === "solana" ? rpc("solana", "getLatestBlockhash", [{ commitment: "confirmed" }]) : null,
  ]);
  // The trading wallet pays the network's fees, so the same visit tops it up when it is low.
  const low = t.cap > 0 && fromRaw(gas, c.nativeDecimals) < c.minNative * 2;
  const fees = low ? toRaw(c.minNative * 3, c.nativeDecimals) - gas : 0n;
  return {
    ...about,
    usdc: fromRaw(mine.balance, c.usdcDecimals),
    has_account: mine.account,
    native: fromRaw(own, c.nativeDecimals),
    cap_raw: String(toRaw(t.cap, c.usdcDecimals)),
    fees_raw: String(fees > 0n ? fees : 0n),
    fees: fees > 0n ? fromRaw(fees, c.nativeDecimals) : 0,
    open_account: !opened && t.cap > 0,
    extra_sol: opened || t.cap === 0 ? 0 : fromRaw(SOL_ACCOUNT, 9),
    latest: latest?.value ?? null,
  };
}

/** Believe the chain, not the page: the link counts once the allowance is really there. */
export async function confirmLink(token, owner) {
  const t = readPass(token);
  if (!t) return EXPIRED;
  if (!validAddress(t.chain, owner)) return { status: 400, error: "That is not a wallet address on this network." };
  if (sameAddress(t.chain, owner, t.spender)) return { status: 400, error: "That is your trading wallet itself." };
  const now = await readAllowance(t.chain, owner, t.spender);
  const removing = t.cap === 0;
  if (removing ? now.allowed > 0n : now.allowed === 0n) return { done: false };
  let changed = false;
  await editSettings(t.device, (s) => {
    changed = walletFor(s, t.chain)?.address !== t.spender;
    if (changed) return null;
    const rest = (s.linked_wallets ?? []).filter((l) => l.chain !== t.chain);
    return { ...s, linked_wallets: removing ? rest : [...rest, { chain: t.chain, address: owner, spender: t.spender, cap_usd: t.cap, linked_at: new Date().toISOString() }] };
  });
  if (changed) return { status: 409, error: "Your trading wallet changed in the meantime. Start again in Beast Trader." };
  return { done: true };
}

/** Stop using a linked wallet at once. The allowance itself can only be removed by its owner. */
export const unlink = (deviceId, chain) => editSettings(deviceId, (s) => ({ ...s, linked_wallets: (s.linked_wallets ?? []).filter((l) => l.chain !== chain) }));

const u64 = (n) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(n);
  return b;
};
/** One instruction: move USDC from the linked wallet into the trading wallet, signed by the trading wallet. */
export function drawTransaction({ owner, wallet, amount, blockhash }) {
  const { usdc, usdcDecimals } = CHAINS.solana;
  const keys = [wallet, tokenAccount(owner, usdc), tokenAccount(wallet, usdc), usdc, TOKEN_PROGRAM];
  return Buffer.concat([
    Buffer.from([1]), Buffer.alloc(64), // one signature, still empty
    Buffer.from([1, 0, 2, keys.length]), ...keys.map(base58Bytes), base58Bytes(blockhash),
    Buffer.from([1, 4, 4, 1, 3, 2, 0, 10, 12]), u64(amount), Buffer.from([usdcDecimals]),
  ]).toString("base64");
}

/**
 * Bring in what a purchase still lacks. Does nothing without a linked wallet.
 * @returns null when the trade can go on, or the reason it cannot
 */
export async function topUp({ settings, chain, amount, key, waitMs }) {
  const link = linkedOn(settings, chain);
  const wallet = walletFor(settings, chain);
  if (!link || !wallet) return null;
  const c = CHAINS[chain];
  const have = await tokenBalance(chain, c.usdc, wallet.address);
  if (have >= amount) return null;
  const lacking = amount - have;
  const { usable, balance, allowed } = await readAllowance(chain, link.address, wallet.address);
  if (usable < lacking) {
    const left = fromRaw(usable, c.usdcDecimals).toFixed(2);
    return balance < lacking ? `not enough USDC on ${c.label}: your linked wallet has $${fromRaw(balance, c.usdcDecimals).toFixed(2)}` : allowed > 0n ? `the amount you allowed from your linked wallet is nearly used up: $${left} is left` : "the amount you allowed from your linked wallet is used up, or you removed it. Link the wallet again to go on";
  }
  if (fromRaw(await nativeBalance(chain, wallet.address), c.nativeDecimals) < c.minNative) return `add about ${c.minNative * 3} ${c.native} on ${c.label} to the trading wallet to pay network fees`;
  let hash;
  if (c.kind === "evm") hash = await sendEvm(wallet.id, chain, { to: c.usdc, data: transferFromData(link.address, wallet.address, lacking) }, `${key}-draw`);
  else {
    const { value } = await rpc("solana", "getLatestBlockhash", [{ commitment: "confirmed" }]);
    const signed = await signSolana(wallet.id, drawTransaction({ owner: link.address, wallet: wallet.address, amount: lacking, blockhash: value.blockhash }), `${key}-draw`);
    hash = readTransaction(signed).signature;
    await rpc("solana", "sendTransaction", [signed, { encoding: "base64", preflightCommitment: "confirmed" }]);
  }
  const r = await waitForTx(chain, hash, wallet.address, { timeoutMs: waitMs });
  if (!r) return "the money from your linked wallet has not arrived yet, so nothing was bought. It will be in your trading wallet shortly";
  return r.ok && r.received(c.usdc) >= lacking ? null : "the network refused to move money from your linked wallet; nothing was bought";
}

/** What the wallet page and the balance show. A chain that cannot be read says so. */
export async function linkedBalances(settings) {
  return Promise.all((settings?.linked_wallets ?? []).filter((l) => chainOf(l.chain)).map(async (l) => {
    const c = CHAINS[l.chain];
    const spender = walletFor(settings, l.chain)?.address;
    const shown = { chain: l.chain, label: c.label, address: l.address, cap_usd: l.cap_usd, linked_at: l.linked_at, native_symbol: c.native };
    try {
      const [a, gas] = await Promise.all([readAllowance(l.chain, l.address, spender ?? l.address), nativeBalance(l.chain, l.address)]);
      const usd = (raw) => fromRaw(raw, c.usdcDecimals);
      return { ...shown, usdc: usd(a.balance), native: fromRaw(gas, c.nativeDecimals), allowed_usd: spender ? usd(a.allowed) : 0, usable_usd: spender ? usd(a.usable) : 0 };
    } catch {
      return { ...shown, usdc: null, native: null, allowed_usd: null, usable_usd: null };
    }
  }));
}
