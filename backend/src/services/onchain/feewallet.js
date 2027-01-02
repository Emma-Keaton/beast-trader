/**
 * The app's own fee wallet. A new person's wallet holds only dollars, and no
 * network accepts dollars for its fee, so somebody has to pay the very first
 * one. This wallet does, once per person and network, and nothing else.
 *
 * Three things keep a mistake or an attack small: the wallet service itself
 * refuses any amount above one first fee, this server stops at a daily and a
 * monthly total, and only people the admin invited are paid for.
 *
 * Every payment is written down before it is sent, under a key that can exist
 * only once. The job that pays holds a lease, so payments never run side by side.
 */
import { findRows, insertNew, loadState, saveState, updateWhere } from "../../store.js";
import { cache } from "../data.js";
import { pricesOn } from "../funds.js";
import { CHAINS, fromRaw, toRaw } from "./chains.js";
import { CallError, base58Bytes, nativeBalance, rpc, txResult } from "./net.js";
import { createPolicy, createWallet, sendEvm, signSolana } from "./privy.js";
import { readTransaction } from "./swap.js";

const KEY = "fee_wallet";
export const MONTH_CAP_USD = 20;
export const DAILY = { min: 1, max: 20, default: 10 };
/** When only this many first fees are left, the admin is told. */
const LOW_AT = 20;
const SYSTEM_PROGRAM = "11111111111111111111111111111111";
/** After this a Solana payment that never showed up can't happen any more. */
const SOLANA_DEAD_MS = 10 * 60_000;
/** The wallet service answers a repeated request with the first answer for a day. */
const REPEAT_MS = 23 * 3600_000;

export const feeWallet = () => loadState(KEY);
const evmChains = Object.entries(CHAINS).filter(([, c]) => c.kind === "evm");
/** A little above the fee, so rounding never gets in the way. */
const most = (c) => toRaw(c.firstFee * 1.05, c.nativeDecimals);

/** What this server may do with the fee wallet: send one small amount. Nothing else matches, so nothing else is allowed. */
export const feePolicies = () => ({
  ethereum: {
    version: "1.0", name: "Beast Trader: first fees (EVM)", chain_type: "ethereum",
    rules: evmChains.map(([, c]) => ({
      name: `One first fee on ${c.label}`, method: "eth_sendTransaction", action: "ALLOW",
      conditions: [
        { field_source: "ethereum_transaction", field: "chain_id", operator: "eq", value: String(c.id) },
        { field_source: "ethereum_transaction", field: "value", operator: "lte", value: `0x${most(c).toString(16)}` },
      ],
    })),
  },
  solana: {
    version: "1.0", name: "Beast Trader: first fees (Solana)", chain_type: "solana",
    rules: [{
      name: "One first fee on Solana", method: "signTransaction", action: "ALLOW",
      conditions: [{ field_source: "solana_system_program_instruction", field: "Transfer.lamports", operator: "lte", value: String(most(CHAINS.solana)) }],
    }],
  },
});

/** Made once, when the admin asks for it. Asking twice at the same moment gives the same wallets. */
export async function createFeeWallet() {
  const have = await feeWallet();
  if (have?.evm) return have;
  const rules = feePolicies();
  const [evmPolicy, solPolicy] = await Promise.all([createPolicy(rules.ethereum), createPolicy(rules.solana)]);
  const day = new Date().toISOString().slice(0, 10);
  const [evm, solana] = await Promise.all([createWallet("ethereum", evmPolicy, `fee-wallet-evm-${evmPolicy}-${day}`), createWallet("solana", solPolicy, `fee-wallet-sol-${solPolicy}-${day}`)]);
  const wallet = { evm, solana, policies: { evm: evmPolicy, solana: solPolicy }, daily_usd: DAILY.default, created_at: new Date().toISOString() };
  // Whoever is first keeps theirs, so money is never sent to a wallet nobody remembers.
  await insertNew("app_state", [{ key: KEY, value: wallet, updated_at: wallet.created_at }], ["key"]);
  return feeWallet();
}

export async function setDailyLimit(usd) {
  const now = await feeWallet();
  if (!now) return null;
  await saveState(KEY, { ...now, daily_usd: usd });
  return feeWallet();
}

export const payments = async () => (await findRows("app_state", { "value->>kind": "first_fee" }, { order: "updated_at.desc", limit: 500 })).map((r) => r.value);
const counted = (p) => p.status !== "failed";
const spentSince = (list, since) => list.filter((p) => counted(p) && p.at >= since).reduce((t, p) => t + p.usd, 0);
export function spending(list, now = Date.now()) {
  const day = new Date(now).toISOString();
  return { today_usd: spentSince(list, day.slice(0, 10)), month_usd: spentSince(list, day.slice(0, 7)) };
}

const addressOn = (w, c) => (c.kind === "solana" ? w.solana.address : w.evm.address);

/** What the admin sees. A network that can't be read says so. */
export async function feeWalletView() {
  const w = await feeWallet();
  if (!w) return { created: false };
  const [list, prices] = await Promise.all([payments(), pricesOn("binance").catch(() => ({}))]);
  const chains = await Promise.all(Object.entries(CHAINS).map(async ([chain, c]) => {
    const raw = await nativeBalance(chain, addressOn(w, c)).catch(() => null);
    const native = raw === null ? null : fromRaw(raw, c.nativeDecimals);
    const price = prices[c.native] ?? null;
    return { chain, label: c.label, native, symbol: c.native, usd: native !== null && price ? Number((native * price).toFixed(2)) : null, fee: c.firstFee, fee_usd: price ? Number((c.firstFee * price).toFixed(2)) : null, fees_left: native === null ? null : Math.floor(native / c.firstFee) };
  }));
  const { today_usd, month_usd } = spending(list);
  return {
    created: true, evm: w.evm.address, solana: w.solana.address, daily_usd: w.daily_usd, daily: DAILY, month_cap_usd: MONTH_CAP_USD, today_usd, month_usd, chains,
    payments: list.slice(0, 20).map(({ device, chain, native, usd, status, at, hash }) => ({ user: device, chain, native, symbol: CHAINS[chain].native, usd, status, at, hash: hash ?? null })),
  };
}

/** Networks where a new person's first fee can be paid right now. On the others they bring a little fee coin themselves. */
export const paidChains = () => cache.fetch("fee-wallet:chains", async () => {
  const w = await feeWallet();
  if (!w) return [];
  const able = await Promise.all(Object.entries(CHAINS).map(async ([chain, c]) => {
    const raw = await nativeBalance(chain, addressOn(w, c)).catch(() => 0n);
    return fromRaw(raw, c.nativeDecimals) >= c.firstFee * 1.5 ? chain : null;
  }));
  return able.filter(Boolean);
}, 5 * 60_000).catch(() => []);

const u64 = (n) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(n);
  return b;
};
/** One instruction: send SOL. */
export const solTransfer = ({ from, to, lamports, blockhash }) => Buffer.concat([
  Buffer.from([1]), Buffer.alloc(64), // one signature, still empty
  Buffer.from([1, 0, 1, 3]), ...[from, to, SYSTEM_PROGRAM, blockhash].map(base58Bytes),
  Buffer.from([1, 2, 2, 0, 1, 12, 2, 0, 0, 0]), u64(lamports),
]).toString("base64");

async function send(w, p) {
  const c = CHAINS[p.chain];
  const raw = BigInt(p.raw);
  if (c.kind === "evm") return { hash: await sendEvm(w.evm.id, p.chain, { to: p.to, value: `0x${raw.toString(16)}` }, p.key) };
  const { value } = await rpc("solana", "getLatestBlockhash", [{ commitment: "confirmed" }]);
  const signed = await signSolana(w.solana.id, solTransfer({ from: w.solana.address, to: p.to, lamports: raw, blockhash: value.blockhash }), p.key);
  const hash = readTransaction(signed).signature;
  // From here on it may have been sent, whatever the answer is.
  await rpc("solana", "sendTransaction", [signed, { encoding: "base64", preflightCommitment: "confirmed" }]).catch((err) => console.warn("[feewallet] sending:", err.message));
  return { hash };
}

const rowKey = (device, chain) => `fee:${device}:${chain}`;
const save = async (p, patch) => {
  const next = { ...p, ...patch };
  await saveState(rowKey(p.device, p.chain), next);
  return next;
};

/** What became of a payment that was sent earlier. */
async function follow(w, p, now) {
  const c = CHAINS[p.chain];
  const age = now - Date.parse(p.at);
  if (p.hash) {
    const r = await txResult(p.chain, p.hash, p.to).catch(() => undefined);
    if (r) return save(p, { status: r.ok ? "paid" : "failed" });
    return r === null && c.kind === "solana" && age > SOLANA_DEAD_MS ? save(p, { status: "failed" }) : p;
  }
  // Never answered. If the money is there, it worked. Asking again with the same key can't pay twice within a day; later, somebody has to look.
  const there = await nativeBalance(p.chain, p.to).catch(() => null);
  if (there !== null && there >= (BigInt(p.raw) * 9n) / 10n) return save(p, { status: "paid" });
  if (there !== null && c.kind === "evm" && age < REPEAT_MS) {
    const r = await send(w, p).catch(() => null);
    return r ? save(p, { status: "sent", ...r }) : p;
  }
  return p;
}

/**
 * Pay the first network fee for one person on one network, if it has not been paid.
 * @returns `{ status }`: paid, sent, unknown, failed, or why nothing was sent: none, empty, limit, unread
 */
export async function payFirstFee(device, chain, to, { now = Date.now() } = {}) {
  const w = await feeWallet();
  if (!w) return { status: "none" };
  const c = CHAINS[chain];
  const before = await loadState(rowKey(device, chain));
  if (before && before.status !== "failed") return before.status === "paid" ? before : follow(w, before, now);
  // A failed one may be tried again, but not every two minutes.
  if (before && now - Date.parse(before.at) < 30 * 60_000) return before;

  const price = (await pricesOn("binance").catch(() => ({})))[c.native];
  if (!(price > 0)) return { status: "unread" };
  const usd = Number((c.firstFee * price).toFixed(2));
  const spent = spending(await payments(), now);
  if (spent.today_usd + usd > w.daily_usd || spent.month_usd + usd > MONTH_CAP_USD) return { status: "limit" };
  const raw = toRaw(c.firstFee, c.nativeDecimals);
  // Half a fee stays behind, to pay for the sending.
  if ((await nativeBalance(chain, addressOn(w, c))) < raw + raw / 2n) return { status: "empty" };

  const attempt = (before?.attempt ?? 0) + 1;
  const p = { kind: "first_fee", device, chain, to, raw: String(raw), native: c.firstFee, usd, status: "unknown", attempt, key: `fee-${device}-${chain}-${attempt}`, at: new Date(now).toISOString() };
  const [mine] = before
    ? await updateWhere("app_state", { key: rowKey(device, chain), "value->>attempt": String(before.attempt) }, { value: p, updated_at: p.at })
    : await insertNew("app_state", [{ key: rowKey(device, chain), value: p, updated_at: p.at }], ["key"]);
  if (!mine) return { status: "unknown" };
  try {
    return await save(p, { status: "sent", ...(await send(w, p)) });
  } catch (err) {
    console.warn(`[feewallet] ${chain}: ${err.message}`);
    // On Solana this server sends the payment itself, so an error while signing means it was never sent.
    return save(p, { status: c.kind === "solana" || (err instanceof CallError && !err.sent) ? "failed" : "unknown" });
  }
}

/** Networks that are running low: ones that were funded before, or that somebody is waiting for. Each is named once until it is topped up. */
export async function lowChains(waiting = new Set()) {
  const w = await feeWallet();
  if (!w) return [];
  const [told, funded] = [{ ...(w.told ?? {}) }, { ...(w.funded ?? {}) }];
  const news = [];
  await Promise.all(Object.entries(CHAINS).map(async ([chain, c]) => {
    const raw = await nativeBalance(chain, addressOn(w, c)).catch(() => null);
    if (raw === null) return;
    if (raw > 0n) funded[chain] = true;
    const left = Math.floor(fromRaw(raw, c.nativeDecimals) / c.firstFee);
    const state = left < 1 ? "empty" : left < LOW_AT ? "low" : null;
    if (!state) delete told[chain];
    else if (told[chain] !== state && !(told[chain] === "empty" && state === "low") && (funded[chain] || waiting.has(chain))) {
      told[chain] = state;
      news.push({ chain, label: c.label, symbol: c.native, left, address: addressOn(w, c) });
    }
  }));
  if (JSON.stringify([told, funded]) !== JSON.stringify([w.told ?? {}, w.funded ?? {}])) await saveState(KEY, { ...(await feeWallet()), told, funded });
  return news;
}
