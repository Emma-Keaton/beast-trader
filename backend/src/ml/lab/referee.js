/**
 * The referee: one model that learns from every kind of trade, whoever made it.
 *
 * Each strategy has its own model, which only ever sees that strategy's own
 * purchases. The referee instead sees tips, trades placed by hand, live trades
 * and strategy trades side by side, and answers one question about a trade
 * somebody wants to make: do trades like this one tend to make money?
 *
 * It starts with no say. It may refuse trades only while refusing has been
 * shown to help on later trades it never learned from.
 */
import { fit, predictProbability } from "../logistic.js";
import { normalCDF } from "../stats.js";
import { BAR_MS, FEATURES, WARMUP, featuresAt } from "./strategies.js";

const DAY = 86_400_000;
/** Inputs that mean the opposite for somebody betting on a fall. */
const at = (names) => new Set(names.map((n) => FEATURES.indexOf(n)));
const FLIPPED = at(["ret_1", "ret_6", "ret_42", "gap_20", "gap_50", "btc_ret_6", "btc_gap_50", "money_flow", "funding"]);
const MIRRORED = at(["rsi", "range_pos"]);
export const INPUTS = [...FEATURES, "is_sale", "is_tip", "by_hand", "stop_distance", "target_distance"];
/** Share of trades it would refuse. Fixed in advance, never tuned to results. */
const REFUSE = 0.3;
export const NEEDS = { trades: 300, days: 60 };

const near = (x) => (Number.isFinite(x) ? Math.max(0, Math.min(0.5, x)) : 0);

/**
 * What the referee sees. `c` and `btc` are series, `i` and `j` the last bars
 * that had closed when the trade was made.
 * @param trade `{ side, kind: "tip" | "hand" | "strategy", entry, stop, target }`
 */
export function inputsFor(trade, c, i, btc, j, ctx = {}) {
  if (i < WARMUP || !(c.atr[i] > 0)) return null;
  const sale = trade.side === "sell";
  const x = featuresAt(c, i, btc, j, ctx).map((v, k) => (!sale ? v : FLIPPED.has(k) ? -v : MIRRORED.has(k) ? 1 - v : v));
  const away = (p) => near(Math.abs(Number(p) / trade.entry - 1));
  return [...x, sale ? 1 : 0, trade.kind === "tip" ? 1 : 0, trade.kind === "hand" ? 1 : 0, trade.stop ? away(trade.stop) : 0, trade.target ? away(trade.target) : 0];
}

/** Index of the last bar that had closed at `at`, or -1. */
export function closedBefore(c, at) {
  let [lo, hi] = [0, c.n];
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (c.t[mid] + BAR_MS <= at) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/**
 * Trades as lessons, described by the prices everybody could see at the time.
 * @param cases  `[{ t, symbol, chain, side, kind, entry, stop, target, ret }]`
 * @param seriesOf `(symbol) => series | null`
 */
export function lessonsFrom(cases, seriesOf, { moodAt = () => 0, fundingAt = () => 0 } = {}) {
  const btc = seriesOf("BTC");
  const out = [];
  const seen = new Set();
  for (const trade of cases) {
    if (trade.chain !== "cex") continue; // on-chain trades teach the on-chain strategy
    const key = `${trade.symbol}:${trade.side}:${Math.floor(trade.t / BAR_MS)}`;
    const c = seen.has(key) ? null : seriesOf(trade.symbol);
    if (!c) continue;
    const [i, j] = [closedBefore(c, trade.t), closedBefore(btc, trade.t)];
    if (i < WARMUP || j < WARMUP || trade.t - c.t[i] > DAY) continue;
    const x = inputsFor({ ...trade, entry: trade.entry > 0 ? trade.entry : c.close[i] }, c, i, btc, j, { mood: moodAt(trade.t), funding: fundingAt(trade.symbol, trade.t) });
    if (!x) continue;
    seen.add(key);
    out.push({ t: trade.t, ret: trade.ret, kind: trade.kind, x });
  }
  return out;
}

/** A strategy's own trades in the referee's terms, an even sample of at most `max`. */
export function strategyLessons(trades, params, max = 2000) {
  const step = Math.max(1, trades.length / max);
  const atr = FEATURES.indexOf("atr_pct");
  return Array.from({ length: Math.min(max, trades.length) }, (_, k) => trades[Math.floor(k * step)])
    .map((r) => ({ t: r.t, ret: r.ret, kind: "strategy", x: [...r.x, 0, 0, 0, near(params.stop * r.x[atr]), near(params.target * r.x[atr])] }));
}

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const daily = (rows) => [...Map.groupBy(rows, (r) => Math.floor(r.t / DAY)).values()].map((g) => mean(g.map((r) => r.ret)));

const learnFrom = (rows) => fit(rows.map((r) => r.x), rows.map((r) => (r.ret > 0 ? 1 : 0)), { epochs: Math.max(20, Math.min(200, Math.ceil(3e6 / rows.length))), l2: 0.05, featureNames: INPUTS });
const cutOf = (model, rows) => {
  const p = rows.map((r) => predictProbability(model, r.x)).sort((a, b) => a - b);
  return p[Math.floor(p.length * REFUSE)];
};

/** How sure it is that days in `a` were better than days in `b`. */
function surer(a, b) {
  if (a.length < 10 || b.length < 10) return 0;
  const spread = (d) => { const m = mean(d); return mean(d.map((x) => (x - m) ** 2)) / (d.length - 1); };
  return normalCDF((mean(a) - mean(b)) / (Math.sqrt(spread(a) + spread(b)) || Infinity));
}

/**
 * @param rows `[{ t, ret, x, kind }]`, one row per real decision (copies removed)
 * @returns `{ model, threshold, helps, record }`, or null with too few trades
 */
export function buildReferee(rows) {
  const all = rows.filter((r) => Number.isFinite(r.ret) && r.x?.length === INPUTS.length).map((r) => ({ ...r, ret: Math.max(-0.5, Math.min(0.5, r.ret)) })).sort((a, b) => a.t - b.t);
  // Strategy trades have their own models. They teach here, but do not get to vote on whether it helps.
  const asked = all.filter((r) => r.kind !== "strategy");
  if (asked.length < NEEDS.trades || (asked.at(-1).t - asked[0].t) / DAY < NEEDS.days) return null;

  // Walk forward: learn from everything before a block, then judge the block. A week's gap keeps unfinished trades out.
  const tested = [];
  for (const [a, b] of [[0.5, 0.67], [0.67, 0.84], [0.84, 1]]) {
    const block = asked.slice(Math.floor(asked.length * a), Math.floor(asked.length * b));
    const before = all.filter((r) => r.t < block[0].t - 7 * DAY);
    if (before.length < NEEDS.trades / 3) continue;
    const m = learnFrom(before);
    const cut = cutOf(m, before.filter((r) => r.kind !== "strategy"));
    tested.push(...block.map((r) => ({ ...r, kept: predictProbability(m, r.x) >= cut })));
  }
  const kept = tested.filter((r) => r.kept);
  const refused = tested.filter((r) => !r.kept);
  const sure = surer(daily(kept), daily(refused));
  const helps = kept.length >= 50 && refused.length >= 30 && sure >= 0.9 && mean(refused.map((r) => r.ret)) < 0;
  const model = learnFrom(all);
  const kinds = Object.fromEntries([...Map.groupBy(all, (r) => r.kind)].map(([kind, g]) => [kind, g.length]));
  const part = (g) => ({ trades: g.length, average: g.length ? Number(mean(g.map((r) => r.ret)).toFixed(5)) : null, won: g.length ? Number((g.filter((r) => r.ret > 0).length / g.length).toFixed(3)) : null });
  return { model, threshold: Number(cutOf(model, asked).toFixed(4)), helps, record: { learned_from: kinds, tested: tested.length, certainty: Number(sure.toFixed(3)), kept: part(kept), refused: part(refused) } };
}
