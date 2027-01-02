/**
 * The trading strategies the app learns with, and the numbers they look at.
 *
 * Every strategy only buys, then sells at a stop, a target or a time limit.
 * That is what the app can really do with spot coins, so a practice result
 * describes something live trading could have done.
 *
 * All values for bar `i` use bars up to and including `i`, never later ones.
 */
import { awesome, cci, deviation, direction, fairPrice, macd, moneyFlow, quickRsi, risingRun, sar, stochastic, supertrend, thrust, tiredSellers, together } from "./indicators.js";

/** Bars are four hours long. */
export const BAR_MS = 4 * 3600_000;

/** What each strategy's model sees at the moment of entry, in this order. */
export const FEATURES = [
  "ret_1", "ret_6", "ret_42", "gap_20", "gap_50", "rsi", "atr_pct", "volume_z",
  "range_pos", "btc_ret_6", "btc_gap_50", "mood", "money_flow", "funding",
];

const pairs = (a, b) => a.flatMap((x) => b.map((y) => ({ ...x, ...y })));
/** Whether to buy only while Bitcoin, and with it the whole market, is above its recent average. */
const withMarket = (list) => pairs(list, [{ market: false }, { market: true }]);
const EXITS = [{ stop: 1.5, target: 3, maxBars: 18 }, { stop: 2.5, target: 4, maxBars: 30 }];

export const STRATEGIES = {
  trend: {
    name: "Ride the trend",
    plain: "Buys when a coin's price starts climbing steadily, and holds while it lasts.",
    variants: withMarket(pairs([{ fast: 6, slow: 30 }, { fast: 10, slow: 50 }, { fast: 20, slow: 100 }], EXITS)),
    enter: (c, i, p) => {
      const [f, s] = [c.sma(p.fast), c.sma(p.slow)];
      return f[i] > s[i] && f[i - 1] <= s[i - 1] && c.close[i] > s[i];
    },
  },
  breakout: {
    name: "New highs",
    plain: "Buys when a coin breaks above its recent high with more trading than usual.",
    variants: withMarket(pairs([{ look: 20 }, { look: 40 }, { look: 80 }], EXITS)),
    enter: (c, i, p) => c.close[i] > c.highest(p.look)[i - 1] && c.close[i - 1] <= c.highest(p.look)[i - 2] && c.volume[i] > 1.5 * c.avgVolume[i],
  },
  dip: {
    name: "Buy the dip",
    plain: "Buys a healthy coin after a sharp drop, aiming for the bounce.",
    variants: withMarket(pairs([{ rsi: 35 }, { rsi: 40 }, { rsi: 45 }], [{ stop: 2, target: 2, maxBars: 12 }, { stop: 3, target: 2, maxBars: 18 }])),
    enter: (c, i, p) => c.close[i] > c.sma(200)[i] && c.rsi[i] < p.rsi && c.rsi[i - 1] >= p.rsi,
  },
  surge: {
    name: "Follow big money",
    plain: "Buys when unusually heavy buying pushes a coin up.",
    variants: withMarket(pairs([{ times: 2 }, { times: 3 }, { times: 4 }], EXITS)),
    enter: (c, i, p) => {
      const range = c.high[i] - c.low[i];
      return c.volume[i] > p.times * c.avgVolume[i] && c.close[i] > c.open[i] && range > 0 && (c.close[i] - c.low[i]) / range > 0.66;
    },
  },
  /** The two ideas from open-source projects (see `library.js`) that made money in both halves of two years of prices. */
  bounce: {
    name: "Far below average",
    plain: "Buys when a coin has fallen unusually far below its recent average, aiming for the way back.",
    variants: withMarket(pairs([{ rsi: 30 }, { rsi: 35 }, { average: 200 }], [{ stop: 3, target: 2, maxBars: 18 }, { stop: 3, target: 3, maxBars: 18 }])),
    enter: (c, i, p) => {
      const far = (k) => c.close[k] < c.sma(20)[k] - 2 * deviation(c)[k] && (p.rsi ? c.rsi[k] < p.rsi : c.close[k] > c.sma(p.average)[k]);
      return far(i) && !far(i - 1);
    },
  },
  tired: {
    name: "Tired sellers",
    plain: "Buys after a long, steady fall, when sellers usually run out.",
    variants: withMarket(pairs([{ run: 9, rsi: 35 }, { run: 9, rsi: 40 }, { run: 13, rsi: 40 }], [{ stop: 2.5, target: 3, maxBars: 18 }, { stop: 3, target: 2, maxBars: 18 }])),
    enter: (c, i, p) => {
      const spent = (k) => tiredSellers(c)[k] >= p.run && c.rsi[k] < p.rsi;
      return spent(i) && !spent(i - 1);
    },
  },
  /**
   * No pattern of its own: every coin is a candidate at every bar, and the model
   * alone decides. So it learns from all market movements, not only from the
   * moments another rule picked out, and it must be choosy.
   */
  spotter: {
    name: "AI entry points",
    plain: "Scores every coin it watches, every four hours, and buys only the few moments its model likes best.",
    choosy: true,
    skip: 0.9,
    /** When learning from history, bars left out between two examples of one coin. Neighbours teach nearly the same. */
    rest: 20,
    variants: withMarket([...EXITS, { stop: 2, target: 2, maxBars: 12 }]),
    enter: () => true,
  },
  /** Decentralised coins have no long free price history, so this one is judged on practice trades only. */
  onchain: {
    name: "Rising on-chain coins",
    plain: "Buys newer coins that many people are buying at once, with enough money in the pool to sell again.",
    practiceOnly: true, onchain: true,
    features: ["change_1h", "change_24h", "liquidity", "buy_share", "turnover", "btc_24h", "mood", "money_flow"],
    params: { stopPct: 0.12, targetPct: 0.25, maxBars: 12 },
  },
  /** The same idea on-chain. It learns from every pool reading the app collected, on all seven chains. */
  scout: {
    name: "On-chain entry points",
    plain: "Scores every coin it watches on seven chains, every ten minutes, and buys only the few its model likes best.",
    practiceOnly: true, onchain: true, choosy: true, skip: 0.9,
    features: ["change_1h", "change_24h", "liquidity", "buy_share", "turnover", "btc_24h", "mood", "money_flow"],
    params: { stopPct: 0.08, targetPct: 0.15, maxBars: 6 },
  },
  /** Arbitrage follows a fixed rule in services/arbitrage.js, so there is nothing to train. */
  arb_gap: {
    name: "Price gaps between exchanges",
    plain: "Arbitrage. Buys a coin where it is cheaper and sells it at the same moment where it costs more.",
    practiceOnly: true, arbitrage: true, features: [], params: {},
  },
  arb_carry: {
    name: "Collect futures fees",
    plain: "Arbitrage. Buys a coin and bets the same amount on a fall, so the price hardly matters, and collects the fee futures buyers pay.",
    practiceOnly: true, arbitrage: true, features: [], params: {},
  },
};

export const STRATEGY_IDS = Object.keys(STRATEGIES);

/* ── strategies the app wrote itself ──────────────────────────────────────── */

/** Written by `inventor.js`. The whole rule is in the version's `params`, as data. */
export const isInvented = (id) => /^ai_[0-9a-f]{10}$/.test(String(id));

/** One condition over a whole series, worked out once however many rules use it. */
const CHECKS = {
  above_average: (c, v) => c.close.map((x, i) => x > c.sma(v)[i]),
  below_average: (c, v) => c.close.map((x, i) => x < c.sma(v)[i]),
  new_high: (c, v) => c.close.map((x, i) => i > 0 && x > c.highest(v)[i - 1]),
  new_low: (c, v) => c.low.map((x, i) => i > 0 && x < c.lowest(v)[i - 1]),
  rose: (c, v) => c.close.map((x, i) => i >= 6 && x / c.close[i - 6] - 1 > v / 100),
  fell: (c, v) => c.close.map((x, i) => i >= 6 && x / c.close[i - 6] - 1 < -v / 100),
  week_up: (c, v) => c.close.map((x, i) => i >= 42 && x / c.close[i - 42] - 1 > v / 100),
  week_down: (c, v) => c.close.map((x, i) => i >= 42 && x / c.close[i - 42] - 1 < -v / 100),
  busy: (c, v) => c.volume.map((x, i) => x > v * c.avgVolume[i]),
  quiet: (c, v) => c.volume.map((x, i) => x < v * c.avgVolume[i]),
  oversold: (c, v) => c.rsi.map((x) => x < v),
  strong: (c, v) => c.rsi.map((x) => x > v),
  closes_high: (c, v) => c.close.map((x, i) => c.high[i] > c.low[i] && (x - c.low[i]) / (c.high[i] - c.low[i]) >= v),
  closes_low: (c, v) => c.close.map((x, i) => c.high[i] > c.low[i] && (x - c.low[i]) / (c.high[i] - c.low[i]) <= v),
  calm: (c, v) => c.atr.map((x, i) => x / c.close[i] < v),
  wild: (c, v) => c.atr.map((x, i) => x / c.close[i] > v),
  turning_up: (c) => macd(c).line.map((x, i) => x > macd(c).signal[i]),
  averages_up: (c, v) => c.sma(20).map((x, i) => x > c.sma(v)[i]),
  trending: (c, v) => direction(c).adx.map((x, i) => x > v && direction(c).plus[i] > direction(c).minus[i]),
  above_trail: (c, v) => supertrend(c, v).map((x) => x > 0),
  dots_below: (c) => sar(c).map((x) => x > 0),
  far_below: (c, v) => c.close.map((x, i) => x < c.sma(20)[i] - v * deviation(c)[i]),
  far_above: (c, v) => c.close.map((x, i) => x > c.sma(20)[i] + v * deviation(c)[i]),
  squeezed: (c, v) => c.close.map((_, i) => 2 * deviation(c)[i] < v * c.atr[i]),
  low_turn: (c, v) => stochastic(c).k.map((x, i) => i > 0 && x < v && x > stochastic(c).d[i] && stochastic(c).k[i - 1] <= stochastic(c).d[i - 1]),
  stretched_down: (c, v) => cci(c).map((x) => x < -v),
  money_left: (c, v) => moneyFlow(c).map((x) => x < v),
  panic: (c, v) => quickRsi(c).map((x) => x < v),
  above_paid: (c, v) => c.close.map((x, i) => x > fairPrice(c, v)[i]),
  below_paid: (c, v) => c.close.map((x, i) => x < fairPrice(c, v)[i]),
  speeding_up: (c) => awesome(c).map((x) => x > 0),
  rising_run: (c, v) => risingRun(c).map((x) => x >= v),
  tired_sellers: (c, v) => tiredSellers(c).map((x) => x >= v),
  hammer: (c, v) => c.close.map((x, i) => Math.min(x, c.open[i]) - c.low[i] > v * Math.abs(x - c.open[i]) && Math.min(x, c.open[i]) - c.low[i] > 0.6 * (c.high[i] - c.low[i])),
  burst: (c, v) => c.close.map((x, i) => i > 0 && x - c.close[i - 1] > v * c.atr[i - 1]),
  day_break: (c, v) => c.close.map((x, i) => i >= 6 && x > c.close[i - 6] + v * thrust(c)[i - 6]),
  trade_against: (c, v) => together(c).map((x) => x < -v),
};
export const CHECK_IDS = Object.keys(CHECKS);
/** Where in a series one condition holds. */
const holds = (c, { is, value }) => c.once(`is:${is}:${value}`, () => Uint8Array.from(CHECKS[is](c, value)));
const INVENTED = {
  invented: true,
  /** All conditions true now, and not already true a bar ago, so one move is bought once. */
  enter(c, i, p) {
    let last = LAST_RULE.get(c);
    if (last?.p !== p) {
      const hits = p.when.map((s) => holds(c, s));
      last = { p, all: hits[0].map((_, k) => (hits.every((h) => h[k]) ? 1 : 0)) };
      LAST_RULE.set(c, last);
    }
    return last.all[i] === 1 && last.all[i - 1] !== 1;
  },
};
/** The rule a series was last asked about, so a whole history is checked in one go. */
const LAST_RULE = new WeakMap();

/** What the app knows about a strategy, built in or written by itself. */
export const strategyOf = (id) => (Object.hasOwn(STRATEGIES, id) ? STRATEGIES[id] : isInvented(id) ? INVENTED : undefined);

/** Bars needed before the first usable value. */
export const WARMUP = 201;

/** The largest (or smallest) of each `len` values, in one pass however long `len` is. */
function extreme(src, len, beats) {
  const out = new Array(src.length).fill(NaN);
  const best = []; // positions whose value may still be the answer
  let head = 0;
  for (let i = 0; i < src.length; i++) {
    while (best.length > head && beats(src[i], src[best.at(-1)])) best.pop();
    best.push(i);
    if (best[head] <= i - len) head++;
    if (i >= len - 1) out[i] = src[best[head]];
  }
  return out;
}

/** Price series with lazily computed indicators. */
export function series(bars) {
  const get = (k) => bars.map((b) => b[k]);
  const [open, high, low, close, volume] = ["o", "h", "l", "c", "v"].map(get);
  const n = bars.length;
  const memo = new Map();
  const once = (key, fn) => (memo.has(key) ? memo.get(key) : (memo.set(key, fn()), memo.get(key)));
  const rolling = (src, len) => {
    const out = new Array(n).fill(NaN);
    let sum = 0;
    for (let i = 0; i < n; i++) {
      sum += src[i];
      if (i >= len) sum -= src[i - len];
      if (i >= len - 1) out[i] = sum / len;
    }
    return out;
  };
  /** Wilder smoothing. */
  const smooth = (src, len) => {
    const out = new Array(n).fill(NaN);
    let v = 0;
    for (let i = 1; i < n; i++) {
      v = i <= len ? v + src[i] / len : (v * (len - 1) + src[i]) / len;
      if (i >= len) out[i] = v;
    }
    return out;
  };
  const change = close.map((c, i) => (i ? c - close[i - 1] : 0));
  const up = smooth(change.map((d) => Math.max(d, 0)), 14);
  const down = smooth(change.map((d) => Math.max(-d, 0)), 14);
  return {
    once, t: get("t"), open, high, low, close, volume, n,
    sma: (len) => once(`sma${len}`, () => rolling(close, len)),
    highest: (len) => once(`hi${len}`, () => extreme(high, len, (a, b) => a >= b)),
    lowest: (len) => once(`lo${len}`, () => extreme(low, len, (a, b) => a <= b)),
    atr: smooth(high.map((h, i) => (i ? Math.max(h - low[i], Math.abs(h - close[i - 1]), Math.abs(low[i] - close[i - 1])) : 0)), 14),
    rsi: up.map((u, i) => (Number.isFinite(u) ? 100 - 100 / (1 + u / (down[i] || 1e-12)) : NaN)),
    /** Average of the 20 bars BEFORE this one, so a surge does not hide itself. */
    avgVolume: [NaN, ...rolling(volume, 20).slice(0, -1)],
    volumeSd: once("vsd", () => {
      const [m, m2] = [rolling(volume, 20), rolling(volume.map((v) => v * v), 20)];
      return m.map((x, i) => Math.sqrt(Math.max(m2[i] - x * x, 0)));
    }),
  };
}

const clip = (x, lim = 10) => (Number.isFinite(x) ? Math.max(-lim, Math.min(lim, x)) : 0);

/** How the market as a whole is doing: Bitcoin's change over the last 30 days. */
const MONTH = 180;
export function marketState(btc, j) {
  const change = j >= MONTH ? btc.close[j] / btc.close[j - MONTH] - 1 : 0;
  return change > 0.08 ? "rising" : change < -0.08 ? "falling" : "flat";
}

/** Does this strategy want to buy at bar `i`? `j` is Bitcoin's bar at the same time. */
export function wants(id, params, c, i, btc, j) {
  if (!(c.atr[i] > 0) || !strategyOf(id).enter(c, i, params)) return false;
  // Signals the improver added to a built-in strategy.
  if (params.and && !params.and.every((s) => holds(c, s)[i])) return false;
  if (params.state && marketState(btc, j) !== params.state) return false;
  return !params.market || (j >= 0 && btc.close[j] > btc.sma(100)[j]);
}

/**
 * @param c   the coin's series, `btc` Bitcoin's series
 * @param j   Bitcoin's bar index at the same time as `i`
 * @param ctx `{ mood, flow, funding }`, each 0 when unknown
 */
export function featuresAt(c, i, btc, j, { mood = 0, flow = 0, funding = 0 } = {}) {
  const ret = (s, at, k) => s.close[at] / s.close[at - k] - 1;
  const atr = c.atr[i];
  const [lo, hi] = [c.lowest(20)[i], c.highest(20)[i]];
  return [
    clip(ret(c, i, 1)), clip(ret(c, i, 6)), clip(ret(c, i, 42)),
    clip((c.close[i] - c.sma(20)[i]) / atr), clip((c.close[i] - c.sma(50)[i]) / atr),
    clip(c.rsi[i] / 100), clip(atr / c.close[i]),
    clip((c.volume[i] - c.avgVolume[i]) / (c.volumeSd[i] || Infinity)),
    clip((c.close[i] - lo) / (hi - lo || Infinity)),
    clip(j >= 6 ? ret(btc, j, 6) : 0), clip(j >= 50 ? (btc.close[j] - btc.sma(50)[j]) / btc.atr[j] : 0),
    clip(mood), clip(flow), clip(funding),
  ];
}

/** Stop and target prices for an entry at `price`. */
export function levels(id, params, price, atr) {
  if (params.stopPct) return { stop: price * (1 - params.stopPct), target: price * (1 + params.targetPct) };
  return { stop: Math.max(price - params.stop * atr, price * 0.5), target: price + params.target * atr };
}
