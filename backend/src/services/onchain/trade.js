/**
 * On-chain orders: buy, watch, sell.
 *
 * An order row is the position. A filled BUY stays `filled_live` until a real
 * sale closes it, so profit and loss here always comes from money that moved.
 */
import { config } from "../../config.js";
import { everyRow, getSettings, insertRow, updateRow, updateWhere } from "../../store.js";
import { recordLive } from "../../ml/chains.js";
import { resolveHorizonMs } from "../../ml/paper.js";
import { pairByAddress } from "../data.js";
import { creditSource, liveExitsEnabled } from "../executor.js";
import { persistBreakers, syncSafety } from "../safety.js";
import { alertSettled, alertTrouble } from "../tradealerts.js";
import { CHAINS, chainOf, fromRaw, isTokenAddress, sameAddress, toRaw } from "./chains.js";
import { tokenBalance, tokenDecimals } from "./net.js";
import { topUp } from "./linked.js";
import { lookUp, swap } from "./swap.js";
import { checkToken } from "./tokencheck.js";
import { dailyLimit, walletFor } from "./wallet.js";

const LIVE = { mode: "live", venue: "dex" };
const HOLDING = ["filled_live", "closing"];
const PENDING = ["submitting", "submitted_live"];
/** Longer than any request can run, so a row this old was abandoned. */
const ABANDONED_MS = 10 * 60_000;

const usdOf = (chain, raw) => Number(fromRaw(raw, CHAINS[chain].usdcDecimals).toFixed(6));
const liveOrders = (where) => everyRow("orders", { ...LIVE, ...where });
const statusOf = { filled: "filled_live", failed: "live_failed", unknown: "submitted_live" };

/** Why this coin can't be traded, with either kind of money. */
export function coinIssue(plan) {
  const c = chainOf(plan.chain);
  if (!c) return `${plan.chain} is not a supported trading chain`;
  if (!isTokenAddress(plan.chain, plan.token_mint)) return "this coin has no contract address, so it cannot be traded safely";
  if (sameAddress(plan.chain, plan.token_mint, c.usdc) || sameAddress(plan.chain, plan.token_mint, c.usdt)) return "USDC and USDT are what trades are paid with";
  return null;
}

/** Why this order cannot be sent, before anything is spent. */
export function onchainProblem(plan, settings) {
  if (config.network !== "mainnet") return "on-chain trading only works on the main network";
  const issue = coinIssue(plan);
  if (issue) return issue;
  if (!walletFor(settings, plan.chain)) return "set up your Beast wallet to trade on-chain coins";
  return null;
}

export const sameCoin = (o, plan) => o.side === "BUY" && o.chain === plan.chain && sameAddress(plan.chain, o.token_mint, plan.token_mint);

/** Why an unattended trade is pointless: already held, or nothing to sell. Null means go ahead. */
export async function skipReason(deviceId, plan) {
  if (plan.venue !== "dex") return null;
  const mine = (await liveOrders({ device_id: deviceId })).filter((o) => sameCoin(o, plan));
  if (plan.side === "SELL") return mine.some((o) => o.status === "filled_live") ? null : "your Beast wallet does not hold this coin, so there is nothing to sell";
  return mine.some((o) => [...HOLDING, ...PENDING].includes(o.status)) ? "you already hold this coin" : null;
}

/**
 * Buy, or sell what is held. The caller has already passed the trade gate.
 * @param refuse books a blocked order with a reason
 */
export async function executeOnchain(deviceId, plan, { settings, confirmed, refuse }) {
  const problem = onchainProblem(plan, settings);
  if (problem) return refuse(problem);
  // A user may knowingly add to a position; the app on its own may not.
  const skip = plan.side === "SELL" || !confirmed ? await skipReason(deviceId, plan) : null;
  if (skip) return refuse(skip);

  if (plan.side === "SELL") {
    let last = null;
    for (const o of (await liveOrders({ device_id: deviceId, status: "filled_live" })).filter((o) => sameCoin(o, plan))) {
      last = (await closePosition(o, confirmed ? "you chose to sell" : "a signal said to sell")) ?? last;
    }
    return last ?? refuse("this coin is already being sold");
  }
  const risks = await checkToken(plan.chain, plan.token_mint);
  if (risks.length) return refuse(`the token safety check failed: ${risks.join("; ")}`);

  const row = await insertRow("orders", { device_id: deviceId, ...plan, exchange_id: null, status: "submitting", testnet: false });
  // Counted after booking, so two trades at once cannot both use the last dollars.
  const limit = dailyLimit(settings);
  const since = Date.now() - 24 * 3600_000;
  const spent = (await liveOrders({ device_id: deviceId }))
    .filter((o) => o.side === "BUY" && Date.parse(o.created_at) >= since && !["blocked", "live_failed", "queued_live"].includes(o.status))
    .reduce((t, o) => t + (Number(o.notional_usd) || 0), 0);
  if (spent > limit) return save(row, { status: "blocked", note: `this would pass your $${limit} daily limit for on-chain trades` });

  const wallet = walletFor(settings, plan.chain);
  const amount = toRaw(plan.notional_usd, CHAINS[plan.chain].usdcDecimals);
  // Nothing has been bought yet, so any doubt here simply ends the trade.
  const lacking = await topUp({ settings, chain: plan.chain, amount, key: row.id }).catch((err) => `money could not be moved from your linked wallet: ${err.message}`);
  if (lacking) return save(row, { status: "live_failed", note: lacking });
  const r = await swap({ wallet, chain: plan.chain, side: "BUY", token: plan.token_mint, amount, key: row.id });
  return save(row, await buyPatch(row, r));
}

async function save(row, patch) {
  await updateRow("orders", row.id, patch);
  return { ...row, ...patch };
}

async function buyPatch(o, r) {
  const patch = { status: statusOf[r.status], venue_order_id: r.hash ?? null, note: r.reason ?? null };
  if (r.status !== "filled") return patch;
  const decimals = await tokenDecimals(o.chain, o.token_mint).catch(() => null);
  const paid = usdOf(o.chain, r.spent);
  // Without decimals the coin count is unknown, but the raw amount still sells.
  const qty = decimals === null ? Number(o.qty) : fromRaw(r.received, decimals);
  return {
    ...patch,
    qty,
    qty_raw: String(r.received),
    notional_usd: paid,
    filled_price: paid / qty,
    filled_at: new Date().toISOString(),
    // A trade the user placed by hand is theirs to end; stops still apply.
    due_at: o.model_basis === "manual" ? null : (o.due_at ?? new Date(Date.now() + resolveHorizonMs(o.model_basis)).toISOString()),
    note: `bought on ${CHAINS[o.chain].label}`,
  };
}

/** Sell a whole position for USDC. Whoever claims the row does the selling; everyone else gets null. */
export async function closePosition(position, why) {
  const [o] = await updateWhere("orders", { id: position.id, status: "filled_live" }, { status: "closing", closing_at: new Date().toISOString(), exit_tx: null });
  if (!o) return null;
  const release = (note) => save(o, { status: "filled_live", note });
  let r;
  try {
    const wallet = walletFor(await getSettings(o.device_id), o.chain);
    if (!wallet) return await release("could not sell: the Beast wallet is disconnected");
    const have = await tokenBalance(o.chain, o.token_mint, wallet.address);
    const want = BigInt(o.qty_raw);
    if (have === 0n) return await save(o, { status: "closed_outside", settled_at: new Date().toISOString(), note: "this coin is no longer in the Beast wallet, so the result is unknown" });
    // The key changes per attempt, or a retry would replay the last failure.
    r = await swap({ wallet, chain: o.chain, side: "SELL", token: o.token_mint, amount: have < want ? have : want, key: `${o.id}-${Date.parse(o.closing_at)}` });
  } catch (err) {
    return release(`could not sell: ${err.message}`);
  }
  if (r.status === "failed") return release(`could not sell: ${r.reason}`);
  if (r.status === "unknown") return save(o, { exit_tx: r.hash, note: r.reason });
  return finishSale(o, r, why);
}

async function finishSale(o, r, why) {
  const got = usdOf(o.chain, r.received);
  const paid = Number(o.notional_usd);
  const pnl = got - paid;
  const done = await save(o, {
    status: "settled",
    exit_price: got / Number(o.qty),
    exit_tx: r.hash,
    pnl_usd: Number(pnl.toFixed(6)),
    pnl_pct: Number((pnl / paid).toFixed(6)),
    settled_at: new Date().toISOString(),
    note: `sold: ${why}`,
  });
  recordLive(o.chain, done.pnl_pct, o.lab_trade_id);
  await persistBreakers().catch((err) => console.warn("[onchain] breaker state not saved:", err.message));
  if (o.source_id) await creditSource(o.source_id, done.pnl_pct);
  await alertSettled(o.device_id, done);
  return done;
}

/** Pure: should this position be sold now? */
export function exitReason(o, price, now = Date.now()) {
  if (price > 0 && Number(o.stop_loss) > 0 && price <= Number(o.stop_loss)) return "it reached your stop loss";
  if (price > 0 && Number(o.take_profit) > 0 && price >= Number(o.take_profit)) return "it reached the target";
  if (o.due_at && Date.parse(o.due_at) <= now) return o.venue === "arb" ? "both sides were closed" : "its planned holding time ended";
  return null;
}

/** Settle trades whose outcome was unknown when they were sent. */
async function reconcile(o) {
  const settings = await getSettings(o.device_id);
  const wallet = walletFor(settings, o.chain);
  const selling = o.status === "closing";
  const started = Date.parse(selling ? o.closing_at : o.created_at);
  const old = Date.now() - started > ABANDONED_MS;
  const hash = selling ? o.exit_tx : o.venue_order_id;
  if (!wallet) return;
  if (hash) {
    const r = await lookUp({ chain: o.chain, side: selling ? "SELL" : "BUY", token: o.token_mint, hash, address: wallet.address });
    if (r.status === "filled") return selling ? finishSale(o, r, "confirmed late") : save(o, await buyPatch(o, r));
    // The swap itself expires within five minutes, so by now it can no longer happen.
    if (r.status === "failed" || (old && selling)) return selling ? save(o, { status: "filled_live", note: r.reason }) : save(o, { status: "live_failed", note: r.reason });
  }
  if (!old) return;
  // Nothing to look up: the server stopped, or the wallet service never answered.
  // The wallet's own balance decides whether there is a position to look after.
  if (selling) return save(o, { status: "filled_live", note: "the last sale did not finish; it will be tried again" });
  const held = await tokenBalance(o.chain, o.token_mint, wallet.address);
  if (held === 0n) return save(o, { status: "live_failed", note: "the trade was not completed" });
  const others = (await liveOrders({ device_id: o.device_id, status: "filled_live" })).filter((p) => p.chain === o.chain && sameAddress(o.chain, p.token_mint, o.token_mint)).reduce((t, p) => t + BigInt(p.qty_raw), 0n);
  if (held <= others) return save(o, { status: "live_failed", note: "the trade was not completed" });
  const spent = toRaw(o.notional_usd, CHAINS[o.chain].usdcDecimals);
  return save(o, await buyPatch(o, { status: "filled", hash: hash ?? null, spent, received: held - others }));
}

/** Every minute: confirm unsettled trades, then sell what reached a stop, target or time limit. */
export async function managePositions({ priceOf = async (o) => (await pairByAddress(o.chain, o.token_mint))?.price_usd ?? null, budgetMs = 200_000 } = {}) {
  const out = { open: 0, sold: 0, checked: 0, failed: 0 };
  if (!liveExitsEnabled()) return { ...out, off: true };
  const deadline = Date.now() + budgetMs;
  const rows = (await Promise.all([...PENDING, ...HOLDING].map((status) => liveOrders({ status })))).flat();
  const guard = async (o, fn) => {
    if (Date.now() > deadline) return;
    try {
      await fn();
    } catch (err) {
      out.failed++;
      console.warn(`[onchain] ${o.id}: ${err.message}`);
    }
  };
  for (const o of rows.filter((r) => r.status !== "filled_live")) await guard(o, async () => (await reconcile(o), out.checked++));

  const safety = await syncSafety();
  if (!safety.ok || safety.exitsHalted) return { ...out, halted: true };
  for (const o of rows.filter((r) => r.status === "filled_live")) {
    await guard(o, async () => {
      out.open++;
      const settings = await getSettings(o.device_id);
      if (settings?.trading_mode !== "live") return;
      const why = exitReason(o, await priceOf(o));
      if (!why) return;
      const r = await closePosition(o, why);
      if (r?.status === "settled") out.sold++;
      // Once per cause, not once a minute.
      else if (r?.status === "filled_live" && r.note !== o.note) await alertTrouble(o.device_id, r);
    });
  }
  return out;
}

/** What the wallet page shows. */
export const openPositions = async (deviceId) => (await liveOrders({ device_id: deviceId })).filter((o) => [...HOLDING, ...PENDING].includes(o.status)).reverse();
