/**
 * Extra readings of a price chart, for the conditions in `inventor.js`.
 *
 * The ideas come from open-source trading projects (named in `library.js`); the
 * formulas are the published ones, written here from scratch. Each takes a
 * `series()` and looks only backwards. The live app reads a coin from 260 bars,
 * so nothing here may need more history than that to settle.
 */
const nan = (n) => new Array(n).fill(NaN);

/** Average that weighs recent values more. */
export function ema(src, len) {
  const out = nan(src.length);
  const k = 2 / (len + 1);
  let v = NaN;
  let seen = 0;
  for (let i = 0; i < src.length; i++) {
    if (!Number.isFinite(src[i])) continue;
    v = Number.isFinite(v) ? v + k * (src[i] - v) : src[i];
    if (++seen >= len) out[i] = v;
  }
  return out;
}
function mean(src, len) {
  const out = nan(src.length);
  for (let i = len - 1; i < src.length; i++) {
    let s = 0;
    for (let k = i - len + 1; k <= i; k++) s += src[k];
    out[i] = s / len;
  }
  return out;
}
const top = (src, len) => src.map((_, i) => (i < len - 1 ? NaN : Math.max(...src.slice(i - len + 1, i + 1))));
const bottom = (src, len) => src.map((_, i) => (i < len - 1 ? NaN : Math.min(...src.slice(i - len + 1, i + 1))));
const typical = (c) => c.once("typical", () => c.close.map((x, i) => (x + c.high[i] + c.low[i]) / 3));

/** Two averages drawing apart or together: the line, and its own average. */
export const macd = (c) => c.once("macd", () => {
  const slow = ema(c.close, 26);
  const line = ema(c.close, 12).map((x, i) => x - slow[i]);
  return { line, signal: ema(line, 9) };
});

/** How far prices usually stray from their 20-bar average. */
export const deviation = (c) => c.once("sd20", () => c.close.map((_, i) => {
  if (i < 19) return NaN;
  const m = c.sma(20)[i];
  let s = 0;
  for (let k = i - 19; k <= i; k++) s += (c.close[k] - m) ** 2;
  return Math.sqrt(s / 20);
}));

/** Strength of a trend, whichever way (`adx`), and the pull up and down. */
export const direction = (c) => c.once("adx", () => {
  const len = 14;
  const adx = nan(c.n);
  const [plus, minus] = [nan(c.n), nan(c.n)];
  let [tr, up, down, dx, seen] = [0, 0, 0, 0, 0];
  for (let i = 1; i < c.n; i++) {
    const [h, l] = [c.high[i] - c.high[i - 1], c.low[i - 1] - c.low[i]];
    const keep = i > len ? 1 - 1 / len : 1;
    tr = tr * keep + Math.max(c.high[i] - c.low[i], Math.abs(c.high[i] - c.close[i - 1]), Math.abs(c.low[i] - c.close[i - 1]));
    up = up * keep + (h > l && h > 0 ? h : 0);
    down = down * keep + (l > h && l > 0 ? l : 0);
    if (i < len || !(tr > 0)) continue;
    plus[i] = (100 * up) / tr;
    minus[i] = (100 * down) / tr;
    const now = (100 * Math.abs(up - down)) / (up + down || 1);
    dx = ++seen <= len ? dx + now / len : (dx * (len - 1) + now) / len;
    if (seen >= len) adx[i] = dx;
  }
  return { adx, plus, minus };
});

/** A line that follows the price at a distance and flips side when it is crossed. 1 while the price is above it. */
export const supertrend = (c, times) => c.once(`super${times}`, () => {
  const out = new Array(c.n).fill(0);
  let [upper, lower, side] = [Infinity, -Infinity, 0];
  for (let i = 1; i < c.n; i++) {
    if (!(c.atr[i] > 0)) continue;
    const mid = (c.high[i] + c.low[i]) / 2;
    const [u, l] = [mid + times * c.atr[i], mid - times * c.atr[i]];
    upper = u < upper || c.close[i - 1] > upper ? u : upper;
    lower = l > lower || c.close[i - 1] < lower ? l : lower;
    if (side <= 0 && c.close[i] > upper) side = 1;
    else if (side >= 0 && c.close[i] < lower) side = -1;
    out[i] = side;
  }
  return out;
});

/** Dots that trail the price and speed up with it (Wilder). 1 while they sit below it. */
export const sar = (c) => c.once("sar", () => {
  const out = new Array(c.n).fill(0);
  let [side, dot, far, speed] = [1, c.low[0], c.high[0], 0.02];
  for (let i = 1; i < c.n; i++) {
    dot += speed * (far - dot);
    const back = [i - 1, Math.max(i - 2, 0)];
    dot = side > 0 ? Math.min(dot, ...back.map((k) => c.low[k])) : Math.max(dot, ...back.map((k) => c.high[k]));
    if (side > 0 ? c.low[i] < dot : c.high[i] > dot) {
      [side, dot, far, speed] = [-side, far, side > 0 ? c.low[i] : c.high[i], 0.02];
    } else if (side > 0 ? c.high[i] > far : c.low[i] < far) {
      far = side > 0 ? c.high[i] : c.low[i];
      speed = Math.min(speed + 0.02, 0.2);
    }
    out[i] = side;
  }
  return out;
});

/** Where the price sits in its 14-bar range, 0 to 100, smoothed once and twice. */
export const stochastic = (c) => c.once("stoch", () => {
  const [hi, lo] = [c.highest(14), c.lowest(14)];
  const raw = c.close.map((x, i) => (hi[i] > lo[i] ? (100 * (x - lo[i])) / (hi[i] - lo[i]) : 50));
  const k = mean(raw, 3);
  return { k, d: mean(k.map((x) => (Number.isFinite(x) ? x : 50)), 3) };
});

/** Distance from the usual price, in usual distances. */
export const cci = (c) => c.once("cci", () => {
  const t = typical(c);
  const m = mean(t, 20);
  return t.map((x, i) => {
    if (i < 19) return NaN;
    let s = 0;
    for (let k = i - 19; k <= i; k++) s += Math.abs(t[k] - m[i]);
    return (x - m[i]) / ((0.015 * s) / 20 || Infinity);
  });
});

/** Like the relative strength index, but counting the money traded. */
export const moneyFlow = (c) => c.once("mfi", () => {
  const t = typical(c);
  return t.map((_, i) => {
    if (i < 14) return NaN;
    let [up, down] = [0, 0];
    for (let k = i - 13; k <= i; k++) {
      if (t[k] > t[k - 1]) up += t[k] * c.volume[k];
      else if (t[k] < t[k - 1]) down += t[k] * c.volume[k];
    }
    return up + down > 0 ? (100 * up) / (up + down) : 50;
  });
});

/** Strength over two bars only: a very short panic or rush. */
export const quickRsi = (c) => c.once("rsi2", () => {
  let [up, down] = [0, 0];
  return c.close.map((x, i) => {
    if (!i) return NaN;
    const d = x - c.close[i - 1];
    up = (up + Math.max(d, 0)) / 2;
    down = (down + Math.max(-d, 0)) / 2;
    return i < 10 ? NaN : 100 - 100 / (1 + up / (down || 1e-12));
  });
});

/** Average price paid over `len` bars, weighted by how much was traded. */
export const fairPrice = (c, len) => c.once(`vwap${len}`, () => {
  const t = typical(c);
  const out = nan(c.n);
  let [money, coins] = [0, 0];
  for (let i = 0; i < c.n; i++) {
    money += t[i] * c.volume[i];
    coins += c.volume[i];
    if (i >= len) {
      money -= t[i - len] * c.volume[i - len];
      coins -= c.volume[i - len];
    }
    if (i >= len - 1 && coins > 0) out[i] = money / coins;
  }
  return out;
});

/** Recent middle prices against older ones. */
export const awesome = (c) => c.once("ao", () => {
  const mid = c.high.map((h, i) => (h + c.low[i]) / 2);
  const slow = mean(mid, 34);
  return mean(mid, 5).map((x, i) => x - slow[i]);
});

/** Smoothed candles (Heikin-Ashi): how many in a row have been rising. */
export const risingRun = (c) => c.once("ha", () => {
  let [open, run] = [c.open[0], 0];
  return c.close.map((x, i) => {
    const close = (c.open[i] + c.high[i] + c.low[i] + x) / 4;
    run = close > open ? run + 1 : 0;
    open = (open + close) / 2;
    return run;
  });
});

/** Closes in a row below the close four bars earlier. Nine is the classic sign of tired sellers. */
export const tiredSellers = (c) => c.once("td", () => {
  let run = 0;
  return c.close.map((x, i) => (run = i >= 4 && x < c.close[i - 4] ? run + 1 : 0));
});

/** The range of the last four days, for breakouts out of a day's opening price. */
export const thrust = (c) => c.once("thrust", () => {
  const len = 24;
  const [hh, hc, lc, ll] = [c.highest(len), top(c.close, len), bottom(c.close, len), c.lowest(len)];
  return c.close.map((_, i) => Math.max(hh[i] - lc[i], hc[i] - ll[i]));
});

/** Do price and trading rise and fall together? From -1 to 1. */
export const together = (c, len = 20) => c.once(`corr${len}`, () => {
  const v = c.volume.map((x) => Math.log(x + 1));
  return c.close.map((_, i) => {
    if (i < len - 1) return NaN;
    let [x, y, xx, yy, xy] = [0, 0, 0, 0, 0];
    for (let k = i - len + 1; k <= i; k++) {
      const [a, b] = [c.close[k] / c.close[i], v[k]];
      x += a; y += b; xx += a * a; yy += b * b; xy += a * b;
    }
    const spread = Math.sqrt(Math.max(xx - (x * x) / len, 0) * Math.max(yy - (y * y) / len, 0));
    return spread > 1e-12 ? (xy - (x * y) / len) / spread : 0;
  });
});
