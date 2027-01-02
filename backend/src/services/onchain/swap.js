/**
 * One swap from a user's Beast wallet: USDC and a token, USDT to USDC, or a
 * little USDC to the coin that pays network fees.
 *
 * Solana goes through Jupiter, every other chain through KyberSwap's router.
 * The outcome is one of three, and the third matters most:
 *   filled   the chain confirms what was received
 *   failed   nothing was traded
 *   unknown  it may have gone through; never retry, reconcile later
 */
import { config } from "../../config.js";
import { CHAINS, fromRaw, sameAddress } from "./chains.js";
import { CallError, allowance, approveData, call, nativeBalance, tokenBalance, txResult, waitForTx } from "./net.js";
import { EVM_ROUTER, SOLANA_PROGRAMS, TOKEN_PROGRAM } from "./policy.js";
import { sendEvm, signSolana } from "./privy.js";

const KYBER = "https://aggregator-api.kyberswap.com";
const JUPITER_API = "https://api.jup.ag/swap/v2";

/** The most a trade may lose to its own size. Selling accepts more: being stuck is worse. */
const MAX_IMPACT = { BUY: 0.03, SELL: 0.15 };
const SLIPPAGE_BPS = { BUY: 100, SELL: 300 };

const fail = (reason) => ({ status: "failed", reason });

/**
 * @param o `{ wallet, chain, side, token, amount, key }`; amount is the input in base units, key makes retries safe.
 *   `from` and `to` name another pair, and `minGas` how much of the fee coin is enough for this one
 */
export async function swap(o) {
  const c = CHAINS[o.chain];
  const [from, to] = o.from ? [o.from, o.to] : o.side === "BUY" ? [c.usdc, o.token] : [o.token, c.usdc];
  const job = { ...o, from, to, wallet: o.wallet };
  try {
    const [have, gas] = await Promise.all([tokenBalance(o.chain, from, o.wallet.address), nativeBalance(o.chain, o.wallet.address)]);
    if (have < o.amount) {
      return fail(from === c.usdc ? `not enough USDC on ${c.label}: the Beast wallet has $${fromRaw(have, c.usdcDecimals).toFixed(2)}` : "the Beast wallet no longer holds this token");
    }
    if (fromRaw(gas, c.nativeDecimals) < (o.minGas ?? c.minNative)) {
      return fail(`add about ${c.minNative * 3} ${c.native} on ${c.label} to the Beast wallet to pay network fees`);
    }
    return await (c.kind === "solana" ? solanaSwap(job) : evmSwap(job));
  } catch (err) {
    return fail(err.message);
  }
}

/** Read the result from the chain, which is the only record that counts. */
async function settle(job, hash) {
  const r = await waitForTx(job.chain, hash, job.wallet.address, { timeoutMs: job.waitMs });
  return outcome(job, hash, r);
}

export function outcome({ chain, from, to }, hash, r) {
  if (!r) return { status: "unknown", hash, reason: "sent, but the network has not confirmed it yet" };
  if (!r.ok) return { status: "failed", hash, reason: "the network rejected the swap; only the network fee was spent" };
  const [spent, received] = [r.spent(from), r.received(to)];
  // The fee coin leaves no transfer record, so what was paid has to do.
  if (to === CHAINS[chain]?.nativeToken && spent > 0n) return { status: "filled", hash, spent, received: null };
  if (received <= 0n || spent <= 0n) return { status: "unknown", hash, reason: "confirmed, but the amounts could not be read" };
  return { status: "filled", hash, spent, received };
}

// ── Ethereum-type chains ───────────────────────────────────────────────────

async function kyberRoute({ chain, side, from, to, amount }) {
  const q = new URLSearchParams({ tokenIn: from, tokenOut: to, amountIn: String(amount) });
  const { data } = await call(`${KYBER}/${chain}/api/v1/routes?${q}`, { headers: { "x-client-id": "beast-trader" } });
  if (!sameAddress(chain, data?.routerAddress, EVM_ROUTER)) throw new Error("the swap service returned an unexpected contract");
  const { amountInUsd, amountOutUsd } = data.routeSummary;
  const impact = 1 - Number(amountOutUsd) / Number(amountInUsd);
  if (!(impact <= MAX_IMPACT[side])) throw new Error(`the trade would lose ${Number.isFinite(impact) ? `${(impact * 100).toFixed(1)}%` : "an unknown amount"} to its own size`);
  return data.routeSummary;
}

async function evmSwap(job) {
  const { chain, side, from, amount, wallet, key } = job;
  await kyberRoute(job); // Checked before anything is spent on an approval.
  const open = await allowance(chain, from, wallet.address, EVM_ROUTER);
  if (open < amount) {
    // For exactly this amount, so nothing is left open for later. USDT on Ethereum refuses a change without a zero in between.
    const steps = open > 0n && chain === "ethereum" && from === CHAINS.ethereum.usdt ? [0n, amount] : [amount];
    for (const step of steps) {
      const hash = await sendEvm(wallet.id, chain, { to: from, data: approveData(EVM_ROUTER, step) }, `${key}-approve${step ? "" : "-0"}`);
      const ok = await waitForTx(chain, hash, wallet.address, { timeoutMs: job.waitMs });
      if (!ok?.ok) return fail("the network did not confirm the token approval in time; nothing was traded");
    }
  }
  const routeSummary = await kyberRoute(job);
  const { data: built } = await call(`${KYBER}/${chain}/api/v1/route/build`, {
    method: "POST",
    headers: { "x-client-id": "beast-trader" },
    body: { routeSummary, sender: wallet.address, recipient: wallet.address, slippageTolerance: SLIPPAGE_BPS[side], deadline: Math.floor(Date.now() / 1000) + 300 },
  });
  checkKyber(built, routeSummary, job);
  let hash;
  try {
    hash = await sendEvm(wallet.id, chain, { to: EVM_ROUTER, data: built.data }, `${key}-swap`);
  } catch (err) {
    if (err instanceof CallError && !err.sent) return fail(`the wallet refused the swap: ${err.message}`);
    return { status: "unknown", hash: null, reason: `the wallet service did not confirm sending it (${err.message})` };
  }
  return settle(job, hash);
}

/** The built call must go to the router and mention this wallet as the receiver. */
export function checkKyber(built, summary, { chain, wallet, amount }) {
  const receiver = wallet.address.slice(2).toLowerCase().padStart(64, "0");
  if (!sameAddress(chain, built?.routerAddress, EVM_ROUTER) || BigInt(built?.amountIn ?? -1) !== amount || !String(built?.data).toLowerCase().includes(receiver)) {
    throw new Error("the swap service returned a trade that does not match the request");
  }
  if (BigInt(built.amountOut) * 100n < BigInt(summary.amountOut) * 97n) throw new Error("the price moved while the trade was being prepared");
}

// ── Solana ─────────────────────────────────────────────────────────────────

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function base58(bytes) {
  let n = BigInt(`0x${Buffer.from(bytes).toString("hex") || "0"}`);
  let s = "";
  for (; n > 0n; n /= 58n) s = B58[Number(n % 58n)] + s;
  for (const b of bytes) {
    if (b) break;
    s = `1${s}`;
  }
  return s;
}

/** The parts of a Solana transaction worth checking before asking for a signature. */
export function readTransaction(base64) {
  const b = Buffer.from(base64, "base64");
  let at = 0;
  const count = () => {
    let r = 0;
    for (let shift = 0; ; shift += 7) {
      const x = b[at++];
      if (x === undefined) throw new Error("the transaction is cut short");
      r |= (x & 127) << shift;
      if (!(x & 128)) return r;
    }
  };
  const signatures = Array.from({ length: count() }, () => b.subarray(at, (at += 64)));
  if (b[at] & 128) {
    if ((b[at] & 127) !== 0) throw new Error("unsupported transaction version");
    at++;
  }
  const signers = b[at];
  at += 3;
  const keys = Array.from({ length: count() }, () => base58(b.subarray(at, (at += 32))));
  at += 32; // recent blockhash
  const instructions = Array.from({ length: count() }, () => {
    const program = keys[b[at++]];
    const accounts = count();
    at += accounts;
    const length = count();
    return { program, data: b.subarray(at, (at += length)) };
  });
  return { payer: keys[0], signers, signature: signatures[0]?.some(Boolean) ? base58(signatures[0]) : null, instructions };
}

/** Only this wallet signs, and only the programs its permission covers are called. */
export function checkSolana(base64, wallet) {
  const t = readTransaction(base64);
  const allowed = (i) => SOLANA_PROGRAMS.includes(i.program) || (i.program === TOKEN_PROGRAM && i.data[0] === 9);
  if (t.payer !== wallet.address || t.signers !== 1 || !t.instructions.length || !t.instructions.every(allowed)) {
    throw new Error("the swap service returned a trade that does not match the request");
  }
}

async function solanaSwap(job) {
  const { side, from, to, amount, wallet, key } = job;
  const headers = config.jupiterApiKey ? { "x-api-key": config.jupiterApiKey } : {};
  const q = new URLSearchParams({
    inputMint: from, outputMint: to, amount: String(amount), taker: wallet.address, slippageBps: String(SLIPPAGE_BPS[side]),
    // The other routers use programs the wallet's permission does not cover.
    excludeRouters: "jupiterz,dflow,okx", maxSupportedTransactionVersion: "0",
  });
  const order = await call(`${JUPITER_API}/order?${q}`, { headers });
  if (!order.transaction) throw new Error(`no swap is available: ${order.errorMessage ?? order.error ?? "no route"}`);
  if (order.inAmount !== String(amount) || order.inputMint !== from || order.outputMint !== to) throw new Error("the swap service quoted a different trade");
  const impact = Math.abs(Math.min(0, Number(order.priceImpact))) / 100;
  if (!(impact <= MAX_IMPACT[side])) throw new Error(`the trade would lose ${(impact * 100).toFixed(1)}% to its own size`);
  checkSolana(order.transaction, wallet);

  const signedTransaction = await signSolana(wallet.id, order.transaction, `${key}-sign`);
  // Known before sending, so a lost reply can still be looked up.
  const hash = readTransaction(signedTransaction).signature;
  if (!hash) throw new Error("the wallet service returned an unsigned trade");
  let sent = null;
  try {
    sent = await call(`${JUPITER_API}/execute`, { method: "POST", headers, body: { signedTransaction, requestId: order.requestId }, timeoutMs: 60_000 });
  } catch (err) {
    if (err instanceof CallError && !err.sent) return fail(`the swap service refused the trade: ${err.message}`);
  }
  const result = await settle(sent?.status === "Failed" ? { ...job, waitMs: job.waitMs ?? 5000 } : job, hash);
  if (result.status === "unknown" && sent?.status === "Failed") {
    // Its blockhash is still valid for about a minute, so it is not dead yet.
    return { ...result, reason: `the swap service reported a failure (${sent.error ?? sent.code}); checking the network` };
  }
  return result;
}

/** Look up a trade whose outcome was unknown. */
export async function lookUp({ chain, side, token, hash, address }) {
  const c = CHAINS[chain];
  const [from, to] = side === "BUY" ? [c.usdc, token] : [token, c.usdc];
  return outcome({ chain, from, to }, hash, await txResult(chain, hash, address));
}
