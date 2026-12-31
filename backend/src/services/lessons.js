/**
 * Everybody's finished trades, turned into lessons for the referee.
 *
 * Practice and real money, every chain, tips and trades placed by hand. Who
 * made a trade is never part of a lesson: only the coin, the time, the
 * direction, the levels and the result are kept, and users can opt out.
 * Copies of a strategy's purchase are left out, because the strategy already
 * learned from the original and a thousand copies are still one decision.
 */
import { findRows } from "../store.js";
import { BAR_MS } from "../ml/lab/strategies.js";
import { prefsOf } from "./signals/pipeline.js";

async function every(table, where, opts = {}, max = 50_000) {
  const out = [];
  for (;;) {
    const page = await findRows(table, where, { order: "created_at.asc,id.asc", ...opts, limit: 1000, offset: out.length });
    out.push(...page);
    if (page.length < 1000 || out.length >= max) return out;
  }
}

async function optedOut() {
  return new Set((await every("device_settings", {}, { order: "device_id.asc" })).filter((r) => prefsOf(r.settings).share_results === false).map((r) => r.device_id));
}

const average = (a) => a.reduce((s, x) => s + x, 0) / a.length;

/** `[{ t, symbol, chain, address, side, kind, entry, stop, target, ret, people }]`, one per real decision. */
export async function everyonesTrades() {
  const out = await optedOut();
  const [orders, tips] = await Promise.all([every("orders", { status: "settled" }), every("ai_signals", { kind: "trade", judged: true })]);
  const cases = [];
  for (const o of orders) {
    if (out.has(o.device_id) || o.testnet || o.lab_trade_id || o.strategy || o.pnl_pct === null || o.pnl_pct === undefined) continue;
    // A live sale ends a holding. Only in practice is it a bet on a fall.
    if (o.side === "SELL" && o.mode === "live") continue;
    cases.push({
      t: Date.parse(o.filled_at ?? o.created_at), symbol: o.symbol, chain: o.venue === "dex" ? o.chain : "cex", address: o.token_mint ?? null, side: o.side === "SELL" ? "sell" : "buy",
      kind: o.signal_id ? "tip" : "hand", entry: Number(o.filled_price ?? o.limit_price), stop: Number(o.stop_loss) || null, target: Number(o.take_profit) || null, ret: Number(o.pnl_pct),
    });
  }
  for (const s of tips) {
    if (out.has(s.device_id) || !s.side || !s.symbol || s.status === "executed" || s.outcome_return === null || s.outcome_return === undefined) continue;
    cases.push({
      t: Date.parse(s.created_at), symbol: s.symbol, chain: "cex", address: null, side: s.side, kind: "tip",
      entry: s.structured?.entry?.[0] ?? null, stop: s.structured?.stop_loss ?? null, target: s.structured?.take_profits?.[0] ?? null, ret: Number(s.outcome_return),
    });
  }
  // Many people acting on one tip made one decision between them.
  return [...Map.groupBy(cases.filter((c) => Number.isFinite(c.t) && Number.isFinite(c.ret)), (c) => `${c.chain}:${c.address ?? c.symbol}:${c.side}:${Math.floor(c.t / BAR_MS)}`).values()]
    .map((g) => ({ ...g[0], ret: average(g.map((c) => c.ret)), people: g.length }));
}

/**
 * How much worse real purchases were than the price the strategy saw, on
 * average, by venue. Null until twenty of them exist.
 */
export async function realFills() {
  const [orders, out] = await Promise.all([every("orders", { mode: "live", side: "BUY" }), optedOut()]);
  const picks = new Map();
  const extra = { cex: [], dex: [] };
  for (const o of orders) {
    if (!o.lab_trade_id || o.testnet || out.has(o.device_id) || !(Number(o.filled_price) > 0) || !extra[o.venue]) continue;
    if (!picks.has(o.lab_trade_id)) picks.set(o.lab_trade_id, (await findRows("lab_trades", { id: o.lab_trade_id }, { limit: 1, order: "opened_at.desc" }))[0]);
    const seen = Number(picks.get(o.lab_trade_id)?.entry_price);
    if (seen > 0) extra[o.venue].push(Math.max(-0.05, Math.min(0.05, Number(o.filled_price) / seen - 1)));
  }
  return Object.fromEntries(Object.entries(extra).map(([v, list]) => [v, { fills: list.length, extra: list.length >= 20 ? Number(average(list).toFixed(5)) : null }]));
}
