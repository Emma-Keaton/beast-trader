/**
 * The strategy builder: tries each strategy's variants on past prices, trains a
 * model to skip its worse trades, and reports how the result did on history
 * that neither step was allowed to see.
 *
 * Time is split in three. The first half picks the variant and trains the
 * model, the next quarter decides whether the model helps, and the last quarter
 * is only ever measured.
 */
import { fit, predictProbability } from "../logistic.js";
import { BAR_MS, FEATURES, STRATEGIES, WARMUP, featuresAt, levels, series, wants } from "./strategies.js";
import { costOf, summary } from "./record.js";

const MIN_TRAIN_TRADES = 60;
const EPOCHS = 200;
/** The model skips the trades it likes least. Fixed in advance, never tuned to results. */
const SKIP_SHARE = 0.4;

/** Practice happened in today's market with every source connected, so it teaches more than an old replay. */
const PRACTICE_WEIGHT = 3;
/** Inputs with no history to replay. The model may use them only after enough practice trades. */
const LIVE_ONLY = [FEATURES.indexOf("money_flow"), FEATURES.indexOf("funding")];

/**
 * History and practice together. Beside a very long history, three copies of
 * each practice trade would be a whisper, so practice then counts for up to a
 * fifth as much as all of history, and never more than 50 copies.
 */
export function lessons(history, practice, unknown = LIVE_ONLY) {
  const enough = practice.length >= MIN_TRAIN_TRADES;
  const seen = enough ? practice : practice.map((r) => ({ ...r, x: r.x.map((v, i) => (unknown.includes(i) ? 0 : v)) }));
  const copies = Math.max(PRACTICE_WEIGHT, Math.min(50, Math.round(history.length / 5 / (practice.length || 1))));
  return [...history, ...Array.from({ length: copies }, () => seen).flat()];
}

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);

/**
 * Replay one variant over one coin. Buys at the next bar's open. When a bar
 * touches both stop and target the stop is assumed first, because the order
 * inside a bar is unknown.
 *
 * @param ctx.allowed   may this coin be bought at bar `i`? (enough trading, say)
 * @param ctx.costAt    cost of a round trip entered at bar `i`
 * @param ctx.fundingAt what futures buyers were paying at a time, as the live app sees it
 * @param ctx.ended     trading in this coin stopped, so whoever still held it sold at the last price
 * @param ctx.inputs    false leaves out what the model sees, when only results matter
 * @param ctx.from      buys only from this time on, and `ctx.until` up to that one
 */
export function replay(id, params, c, { btc, btcIndex, moodAt = () => 0, cost = costOf("cex"), costAt = () => cost, fundingAt = () => 0, allowed = () => true, ended = false, inputs = true, from = -Infinity, until = Infinity } = {}) {
  const out = [];
  for (let i = WARMUP; i < c.n - 1; i++) {
    if (c.t[i] < from) continue;
    if (c.t[i] > until) break;
    if (!allowed(i)) continue;
    const j = btc ? (btcIndex.get(c.t[i]) ?? -1) : i;
    if (!wants(id, params, c, i, btc ?? c, j)) continue;
    const entry = c.open[i + 1];
    const { stop, target } = levels(id, params, entry, c.atr[i]);
    const last = Math.min(i + params.maxBars, c.n - 1);
    let k = i + 1;
    let exit = null;
    for (; k <= last; k++) {
      // A bar that opens past the stop fills at the open, not at the stop.
      if (c.low[k] <= stop) exit = Math.min(stop, c.open[k]);
      else if (c.high[k] >= target) exit = Math.max(target, c.open[k]);
      if (exit !== null) break;
    }
    if (exit === null) {
      if (last - i < params.maxBars && !ended) break; // still open when the data ends
      k = last;
      exit = c.close[last];
    }
    out.push({
      t: c.t[i],
      end: c.t[k] + BAR_MS,
      ret: exit / entry - 1 - costAt(i),
      ...(inputs ? { x: featuresAt(c, i, btc ?? c, j, { mood: moodAt(c.t[i]), funding: fundingAt(c.t[i]) }) } : {}),
    });
    i = k; // one position per coin at a time
  }
  return out;
}

export const thresholdOf = (model, rows) => {
  const p = rows.map((r) => predictProbability(model, r.x)).sort((a, b) => a - b);
  return p[Math.floor(p.length * SKIP_SHARE)];
};
/** Hundreds of thousands of trades settle in far fewer passes than a few thousand do. */
const passes = (n) => Math.max(8, Math.min(EPOCHS, Math.ceil(3e6 / n)));
export const train = (rows, names = FEATURES) => fit(rows.map((r) => r.x), rows.map((r) => (r.ret > 0 ? 1 : 0)), { epochs: passes(rows.length), l2: 0.02, featureNames: names });

/**
 * @param market   `{ SYMBOL: bars }`, including BTC
 * @param practice settled practice trades of this strategy: `{ t, ret, x }`
 * @returns `{ params, model, threshold, backtest }`, or null with too little data
 */
export function build(id, market, { moodAt, practice = [], replays = [] } = {}) {
  const s = STRATEGIES[id];
  if (s.practiceOnly) return buildFromPractice(s, practice, replays);
  const btc = series(market.BTC);
  const btcIndex = new Map(btc.t.map((t, i) => [t, i]));
  const coins = Object.values(market).filter((b) => b.length > WARMUP + 50).map(series);
  const times = coins.flatMap((c) => [c.t[WARMUP], c.t[c.n - 1]]).filter(Number.isFinite);
  const [from, to] = [Math.min(...times), Math.max(...times)];
  const [cutA, cutB] = [from + (to - from) * 0.5, from + (to - from) * 0.75];

  let best = null;
  for (const params of s.variants) {
    const trades = coins.flatMap((c) => replay(id, params, c, { btc, btcIndex, moodAt })).sort((a, b) => a.t - b.t);
    // A trade must finish inside its own period, or it carries later prices with it.
    const early = trades.filter((r) => r.end <= cutA);
    if (early.length < MIN_TRAIN_TRADES) continue;
    const m = mean(early.map((r) => r.ret));
    const sd = Math.sqrt(mean(early.map((r) => (r.ret - m) ** 2)));
    // The lower end of the likely range, so a lucky handful does not win.
    const score = m - sd / Math.sqrt(early.length);
    if (!best || score > best.score) best = { params, trades, early, score };
  }
  if (!best) return null;

  const middle = best.trades.filter((r) => r.t >= cutA && r.end <= cutB);
  const late = best.trades.filter((r) => r.t >= cutB);
  const first = train(best.early);
  const gate = thresholdOf(first, best.early);
  const kept = middle.filter((r) => predictProbability(first, r.x) >= gate);
  const helps = kept.length >= 15 && mean(kept.map((r) => r.ret)) > mean(middle.map((r) => r.ret));
  const lateKept = helps ? late.filter((r) => predictProbability(first, r.x) >= gate) : late;

  // The version put to work learns from everything, practice included. The
  // numbers below still come from the held-back trades it was judged on.
  const all = lessons(best.trades, practice);
  const model = train(all);
  return {
    params: best.params,
    model,
    threshold: helps ? thresholdOf(model, all) : 0,
    backtest: {
      from: new Date(from).toISOString(),
      held_out_from: new Date(cutB).toISOString(),
      coins: coins.length,
      variants_tried: s.variants.length,
      model_helps: helps,
      trained_on: { history: best.trades.length, practice: practice.length },
      held_out: summary(lateKept.map((r) => r.ret)),
      held_out_unfiltered: summary(late.map((r) => r.ret)),
      returns: lateKept.map((r) => Number(r.ret.toFixed(5))).slice(-400),
    },
  };
}

/**
 * With no price history to replay, take every trade until there are enough to
 * teach a filter: practice trades, and `replays` of coins the collector saw.
 */
function buildFromPractice(s, practice, replays) {
  const rows = [...practice, ...replays].sort((a, b) => a.t - b.t);
  const base = { params: s.params, model: null, threshold: 0, backtest: { trained_on: { history: replays.length, practice: practice.length }, returns: [] } };
  if (rows.length < MIN_TRAIN_TRADES) return base;
  const cut = Math.floor(rows.length * 0.7);
  const [early, late] = [rows.slice(0, cut), rows.slice(cut)];
  const first = train(early, s.features);
  const gate = thresholdOf(first, early);
  const kept = late.filter((r) => predictProbability(first, r.x) >= gate);
  const helps = kept.length >= 8 && mean(kept.map((r) => r.ret)) > mean(late.map((r) => r.ret));
  const model = train(rows, s.features);
  return { ...base, model, threshold: helps ? thresholdOf(model, rows) : 0, backtest: { ...base.backtest, model_helps: helps } };
}
