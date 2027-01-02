/**
 * Builds the strategies from every coin in the archive instead of the eighteen
 * the app trades.
 *
 * Time is split as in `build.js`: the first half chooses the rule and trains
 * the model, the next quarter decides whether the model helps, and the last
 * quarter is only measured. Coins are handled one at a time, because all of
 * them at once would not fit in memory.
 */
import { certainty, summary } from "./record.js";
import { isChoosy, lessons, replay, skipOf, thresholdOf, train, walkForward } from "./build.js";
import { predictProbability } from "../logistic.js";
import { BAR_MS, FEATURES, STRATEGIES, WARMUP, series } from "./strategies.js";
import { invent } from "./inventor.js";
import { improve } from "./improver.js";

const DAY = 86_400_000;
/** A coin must trade this many dollars per four hours, on average, or the prices are not ones anybody could get. */
const MIN_DOLLARS = 50_000;
/** Thinner coins cost more to get in and out of. Fixed in advance, never tuned to results. */
const costFor = (dollars) => (dollars >= 1_000_000 ? 0.003 : dollars >= 200_000 ? 0.005 : 0.008);
/** Coins traded at least this much per four hours ($1 million a day) are ones the app may be watching. */
const WATCHED_DOLLARS = 1_000_000 / 6;
/** Funding has a history here. Only the flow of large trades still has none. */
const UNKNOWN = [FEATURES.indexOf("money_flow")];

/**
 * One coin as unbroken stretches of bars. A pause of over a day, or a price
 * that triples or falls to a third between two bars, means the token was
 * relisted, swapped or renamed. Trading across that would invent results.
 */
export function stretches(d, dataEnd) {
  const out = [];
  let from = 0;
  for (let i = 1; i <= d.t.length; i++) {
    const paused = i < d.t.length && d.t[i] - d.t[i - 1] > DAY;
    const jumped = i < d.t.length && Math.abs(Math.log(d.o[i] / d.c[i - 1])) > Math.log(3);
    if (i < d.t.length && !paused && !jumped) continue;
    if (i - from > WARMUP + 50) {
      const bars = [];
      for (let k = from; k < i; k++) bars.push({ t: d.t[k], o: d.o[k], h: d.h[k], l: d.l[k], c: d.c[k], v: d.v[k] });
      // Trading stopped, rather than the archive ending or the token being swapped.
      out.push({ bars, ended: paused || (i === d.t.length && d.t[i - 1] < dataEnd - DAY) });
    }
    from = i;
  }
  return out;
}

/** What futures buyers paid per hour at a time, in the live app's units. Zero when unknown or old. */
export function fundingLookup(rows = []) {
  const f = rows.map(([t, rate]) => [t * 1000, rate]).sort((a, b) => a[0] - b[0]);
  return (t) => {
    let [lo, hi] = [0, f.length];
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (f[mid][0] <= t) lo = mid + 1;
      else hi = mid;
    }
    if (lo < 2 || t - f[lo - 1][0] > DAY) return 0;
    const hours = Math.min(8, Math.max(1, Math.round((f[lo - 1][0] - f[lo - 2][0]) / 3_600_000)));
    return (f[lo - 1][1] / hours) * 1e4;
  };
}

/**
 * Coins rise and fall together, so 300 purchases on one day are closer to one
 * result than to 300. Averages are taken per day first.
 */
export function byDay(trades) {
  const days = new Map();
  for (const r of trades) {
    const k = Math.floor(r.t / DAY);
    const d = days.get(k) ?? [0, 0];
    d[0] += r.ret;
    d[1]++;
    days.set(k, d);
  }
  return [...days.entries()].sort((a, b) => a[0] - b[0]).map(([, [sum, n]]) => sum / n);
}
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const report = (trades) => {
  const days = byDay(trades);
  return { ...summary(trades.map((r) => r.ret)), days: days.length, day_average: mean(days), certainty: certainty(days) };
};

/**
 * The coins ideas are tested on: those the app trades and the `extra` most
 * traded others. Enough to tell a real pattern from one coin's history, and
 * small enough to try hundreds of ideas on.
 */
export function testbed(data, { core = [], moodAt = () => 0, extraCost = 0, extra = 50 } = {}) {
  const btc = series(stretches(data.coins.BTC, Infinity).at(-1).bars);
  const btcIndex = new Map(btc.t.map((t, i) => [t, i]));
  const [from, end] = [btc.t[WARMUP], btc.t[btc.n - 1]];
  const cuts = { cutA: from + (end - from) * 0.5, cutB: from + (end - from) * 0.75 };
  // Chosen by trading in the first half only. Picking today's favourites would favour coins that went on to do well.
  const early = (d) => d.t.reduce((s, t, i) => (t <= cuts.cutA ? s + d.c[i] * d.v[i] : s), 0);
  const others = Object.keys(data.coins).filter((s) => !core.includes(s)).map((s) => [early(data.coins[s]), s]).sort((a, b) => b[0] - a[0]).slice(0, extra).map(([, s]) => s);
  const coins = [...core.filter((s) => data.coins[s]), ...others].flatMap((symbol) => stretches(data.coins[symbol], end).map(({ bars, ended }) => {
    const dollars = series(bars.map((b) => ({ ...b, c: b.c * b.v }))).sma(30);
    return { c: series(bars), ctx: { btc, btcIndex, moodAt, ended, allowed: (i) => dollars[i] >= MIN_DOLLARS, costAt: (i) => costFor(dollars[i]) + extraCost } };
  }));
  return { coins, cuts };
}

/** Let the app write strategies of its own (`inventor.js`). */
export const inventWide = (data, { core, moodAt, extraCost, extra, bed = testbed(data, { core, moodAt, extraCost, extra }), ...opts } = {}) => invent(bed.coins, bed.cuts, opts);

/** Look for a better version of each strategy in use (`improver.js`). */
export const improveWide = (bed, current, opts) => improve(bed.coins, bed.cuts, current, opts);

/**
 * @param data     from `archive.load()`
 * @param core     the coins the app trades; the record a strategy is judged by
 * @param practice `{ strategy: [{ t, ret, x }] }`
 * @param extraCost what real purchases cost beyond the usual, from everybody's live trades
 * @param rules    `{ id: params }` of strategies the app wrote, rebuilt beside the built-in ones
 * @returns `{ strategy: { params, model, threshold, backtest, trades } | null }`
 */
export function buildWide(ids, data, { moodAt = () => 0, core = [], practice = {}, extraCost = 0, rules = {}, log = () => {} } = {}) {
  const variantsOf = (id) => (rules[id] ? [rules[id]] : STRATEGIES[id].variants);
  const btc = series(stretches(data.coins.BTC, Infinity).at(-1).bars);
  const btcIndex = new Map(btc.t.map((t, i) => [t, i]));
  const [from, end] = [btc.t[WARMUP], btc.t[btc.n - 1]];
  const [cutA, cutB] = [from + (end - from) * 0.5, from + (end - from) * 0.75];
  const isCore = new Set(core);
  const names = Object.keys(data.coins);

  function* prepared() {
    for (const symbol of names) {
      const fundingAt = fundingLookup(data.coins[symbol].funding);
      for (const { bars, ended } of stretches(data.coins[symbol], end)) {
        const c = series(bars);
        const dollars = series(bars.map((b) => ({ ...b, c: b.c * b.v }))).sma(30);
        const allowed = (i) => dollars[i] >= MIN_DOLLARS;
        yield { symbol, c, ctx: { btc, btcIndex, moodAt, fundingAt, ended, allowed, watchedAt: (i) => isCore.has(symbol) || dollars[i] >= WATCHED_DOLLARS, costAt: (i) => costFor(dollars[i]) + extraCost } };
      }
    }
  }

  // First pass: how did every rule do in the first half?
  const tally = Object.fromEntries(ids.map((id) => [id, variantsOf(id).map(() => ({ days: new Map(), n: 0 }))]));
  const used = new Set();
  for (const { symbol, c, ctx } of prepared()) {
    if (c.t[0] > cutA) continue;
    for (const id of ids) variantsOf(id).forEach((params, k) => {
      for (const r of replay(id, params, c, { ...ctx, inputs: false })) {
        if (r.end > cutA) break;
        used.add(symbol);
        const t = tally[id][k];
        const d = t.days.get(Math.floor(r.t / DAY)) ?? [0, 0];
        d[0] += r.ret;
        d[1]++;
        t.n++;
        t.days.set(Math.floor(r.t / DAY), d);
      }
    });
  }
  const chosen = {};
  for (const id of ids) {
    for (const [k, t] of tally[id].entries()) {
      const days = [...t.days.values()].map(([s, n]) => s / n);
      if (days.length < 60) continue;
      const m = mean(days);
      // The lower end of the likely range, so a lucky handful does not win.
      const score = m - Math.sqrt(mean(days.map((x) => (x - m) ** 2)) / days.length);
      if (!chosen[id] || score > chosen[id].score) chosen[id] = { params: variantsOf(id)[k], score };
    }
    log(`${id}: ${chosen[id] ? `${JSON.stringify(chosen[id].params)}, early score ${(chosen[id].score * 100).toFixed(3)}%` : "too few trades"}`);
  }

  // Second pass: the chosen rules only, now with what the model sees.
  const trades = Object.fromEntries(ids.map((id) => [id, []]));
  for (const { symbol, c, ctx } of prepared()) for (const id of ids) {
    if (chosen[id]) for (const r of replay(id, chosen[id].params, c, ctx)) trades[id].push({ ...r, symbol });
  }

  const out = {};
  for (const id of ids) {
    if (!chosen[id]) {
      out[id] = null;
      continue;
    }
    const all = trades[id].sort((a, b) => a.t - b.t);
    const early = all.filter((r) => r.end <= cutA);
    const middle = all.filter((r) => r.t >= cutA && r.end <= cutB);
    const testFrom = isChoosy(id) ? cutA : cutB;
    const late = all.filter((r) => r.t >= testFrom);
    const first = train(early);
    const gate = thresholdOf(first, early, skipOf(id));
    const passes = (r) => predictProbability(first, r.x) >= gate;
    const kept = middle.filter(passes);
    const helps = byDay(kept).length >= 30 && mean(byDay(kept)) > mean(byDay(middle));
    const filters = helps || isChoosy(id);
    const lateKept = isChoosy(id) ? walkForward(all, skipOf(id)) : filters ? late.filter(passes) : late;
    const own = lateKept.filter((r) => r.watched);
    const btcOver = (r) => btc.close[btcIndex.get(r.end - BAR_MS) ?? btc.n - 1] / btc.close[btcIndex.get(r.t) ?? btc.n - 1] - 1;
    const lived = practice[id] ?? [];
    const lesson = lessons(all, lived, UNKNOWN);
    const model = train(lesson);
    log(`${id}: ${all.length} trades, model ${helps ? "helps" : "does not help"}`);
    out[id] = {
      params: chosen[id].params,
      model,
      threshold: filters ? thresholdOf(model, lesson, skipOf(id)) : 0,
      trades: all,
      backtest: {
        dataset: data.id,
        from: new Date(from).toISOString(),
        held_out_from: new Date(testFrom).toISOString(),
        coins: new Set(all.map((r) => r.symbol)).size,
        variants_tried: variantsOf(id).length,
        model_helps: helps,
        trained_on: { history: all.length, practice: lived.length },
        // Judged on the coins the app watches. `every_coin` says whether the idea holds in general.
        held_out: summary(own.map((r) => r.ret)),
        held_out_btc: own.length ? mean(own.map(btcOver)) : null,
        held_out_unfiltered: summary(late.filter((r) => r.watched).map((r) => r.ret)),
        every_coin: report(lateKept),
        every_coin_unfiltered: report(late),
        returns: own.map((r) => Number(r.ret.toFixed(5))).slice(-400),
      },
    };
  }
  return out;
}
