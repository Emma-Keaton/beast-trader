/**
 * A user's own practice trades: closing them, and what they add up to.
 *
 * Practice trades end the way live ones do, at the stop, the target or the time
 * limit, using live prices and the same costs.
 */
import { costOf, summary } from "../ml/lab/record.js";
import { everyRow } from "../store.js";
import { settleOrder } from "./executor.js";
import { priceNow } from "./lab.js";
import { exitReason } from "./onchain/trade.js";

/** What a user's practice must show before real money is allowed. */
export const PRACTICE_PROOF = { minTrades: 20, minDays: 7 };
const WINDOW_MS = 60 * 86_400_000;

/** For a sale, the stop is above the price and the target below it. */
function endOf(o, price, now) {
  if (o.side === "BUY") return exitReason(o, price, now);
  const [stop, target] = [Number(o.stop_loss), Number(o.take_profit)];
  if (stop > 0 && price >= stop) return "it reached your stop loss";
  if (target > 0 && price <= target) return "it reached the target";
  return o.due_at && Date.parse(o.due_at) <= now ? "its planned holding time ended" : null;
}

export async function closePractice({ priceOf = priceNow, now = Date.now() } = {}) {
  const rows = await everyRow("orders", { status: "filled_paper" });
  let closed = 0;
  const prices = new Map();
  for (const o of rows) {
    const key = `${o.venue}:${o.chain}:${o.token_mint ?? o.symbol}`;
    if (!prices.has(key)) prices.set(key, await priceOf(o).catch(() => null));
    const price = prices.get(key);
    const why = price ? endOf(o, price, now) : null;
    if (why && (await settleOrder(o, price, { why, cost: costOf(o.venue) }))) closed++;
  }
  return { open: rows.length - closed, closed };
}

/**
 * Has this user seen the AI make money on paper?
 *
 * Only trades the AI chose count. Tips from outside sources and trades placed by
 * hand are left out, so practice mode stays a safe place to test them. So is
 * arbitrage: it can't use real money yet, so it must not unlock it either.
 */
export async function practiceRecord(deviceId, now = Date.now()) {
  const mine = async (status, opts) => (await everyRow("orders", { device_id: deviceId, mode: "paper", status }, opts)).filter((o) => o.strategy && o.venue !== "arb");
  const [done, open] = await Promise.all([mine("settled", { since: ["settled_at", new Date(now - WINDOW_MS).toISOString()] }), mine("filled_paper")]);
  const s = summary(done.map((o) => Number(o.pnl_pct)));
  const profit = done.reduce((t, o) => t + (Number(o.pnl_usd) || 0), 0);
  const days = done.length ? (now - Date.parse(done[0].created_at)) / 86_400_000 : 0;
  const missing = [];
  if (done.length < PRACTICE_PROOF.minTrades) missing.push(`${PRACTICE_PROOF.minTrades - done.length} more finished practice trades`);
  if (days < PRACTICE_PROOF.minDays) missing.push(`${Math.ceil(PRACTICE_PROOF.minDays - days)} more days of practice`);
  if (!(profit > 0)) missing.push("an overall profit in practice");
  return {
    proven: !missing.length, missing, profit_usd: Number(profit.toFixed(2)), days: Math.floor(days),
    open: open.length, ...s, needed: PRACTICE_PROOF,
    history: done.map((o) => ({ at: o.settled_at, pnl: Number(o.pnl_usd) || 0 })),
  };
}
