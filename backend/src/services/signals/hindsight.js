/**
 * What happened after tips, whether or not anyone traded them. Without this,
 * only accepted tips have a result, and refusing can never be shown right or wrong.
 */
import { findRows, updateWhere } from "../../store.js";
import { BAR_MS } from "../../ml/lab/strategies.js";
import { costOf } from "../../ml/lab/record.js";
import { closedBars } from "../bars.js";

/** A tip is judged two days after it arrived. */
const HOLD_BARS = 12;
const WAIT_MS = (HOLD_BARS + 2) * BAR_MS;

/**
 * Follow the tip from the first bar after it arrived, to its stop, its first
 * target, or two days. Null when the prices do not cover it.
 */
export function tipOutcome(tip, bars, { barMs = BAR_MS, hold = HOLD_BARS, venue = "cex" } = {}) {
  const at = Date.parse(tip.created_at);
  const first = bars.findIndex((b) => b.t >= at);
  if (first < 0 || bars[first].t - at > barMs || bars.length < first + hold) return null;
  const s = tip.structured ?? {};
  const entry = bars[first].o;
  const sign = tip.side === "sell" ? -1 : 1;
  const ahead = (p) => Number(p) > 0 && (Number(p) - entry) * sign > 0;
  const stop = Number(s.stop_loss) > 0 && !ahead(s.stop_loss) ? Number(s.stop_loss) : null;
  const target = (s.take_profits ?? []).map(Number).find(ahead) ?? null;
  let exit = bars[first + hold - 1].c;
  for (const b of bars.slice(first, first + hold)) {
    const [worst, best] = sign > 0 ? [b.l, b.h] : [b.h, b.l];
    // Both inside one bar: assume the bad one came first.
    if (stop && (worst - stop) * sign <= 0) { exit = (b.o - stop) * sign < 0 ? b.o : stop; break; }
    if (target && (best - target) * sign >= 0) { exit = target; break; }
  }
  return Number(((exit / entry - 1) * sign - costOf(venue)).toFixed(6));
}

export async function judgeTips({ now = Date.now(), barsOf = closedBars, maxCoins = 25 } = {}) {
  const tips = await findRows("ai_signals", { kind: "trade", judged: false }, { order: "created_at.asc", limit: 500, range: [["created_at", "lte", new Date(now - WAIT_MS).toISOString()]] });
  const bySymbol = Map.groupBy(tips, (t) => (t.structured?.address ? "" : (t.symbol ?? "")));
  let judged = 0;
  let coins = 0;
  for (const [symbol, list] of bySymbol) {
    let bars = [];
    if (symbol) {
      if (coins++ >= maxCoins) continue; // the rest wait for the next run
      const oldest = Math.min(...list.map((t) => Date.parse(t.created_at)));
      bars = await barsOf(symbol, Math.min(600, Math.ceil((now - oldest) / BAR_MS) + 2), now).catch(() => []);
    }
    for (const t of list) {
      await updateWhere("ai_signals", { id: t.id }, { judged: true, outcome_return: t.side ? tipOutcome(t, bars) : null });
      judged++;
    }
  }
  return { judged };
}

/** How the tips nobody traded turned out. One tip sent to many people counts once. */
export async function refusedTips() {
  const rows = await findRows("ai_signals", { kind: "trade", judged: true }, { limit: 1000 });
  const once = new Map(rows.filter((t) => t.status !== "executed" && t.outcome_return !== null && t.outcome_return !== undefined)
    .map((t) => [`${t.symbol}:${t.side}:${String(t.posted_at).slice(0, 13)}`, Number(t.outcome_return)]));
  const rets = [...once.values()];
  return { trades: rets.length, average: rets.length ? rets.reduce((s, x) => s + x, 0) / rets.length : null };
}
