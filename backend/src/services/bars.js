/**
 * Prices for the coins the strategies trade: history, live prices, and what
 * futures traders are paying. Free and keyless. Hyperliquid answers first
 * because one request covers years of one coin, or the live price of every
 * coin; Binance's public data host is the fallback.
 */
import { TtlCache } from "../core/cache.js";
import { BAR_MS } from "../ml/lab/strategies.js";

const HL = "https://api.hyperliquid.xyz/info";
const BN = "https://data-api.binance.vision/api/v3";

/** Large, liquid coins that every supported exchange lists. */
export const UNIVERSE = (process.env.LAB_SYMBOLS || "BTC,ETH,SOL,BNB,XRP,DOGE,ADA,AVAX,LINK,LTC,DOT,NEAR,UNI,AAVE,SUI,TRX,APT,ARB")
  .split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);

const cache = new TtlCache({ max: 100, staleMs: 60_000, name: "bars" });

async function hyperliquid(body, timeoutMs = 12_000) {
  const res = await fetch(HL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`hyperliquid: ${res.status}`);
  return res.json();
}

async function binance(path) {
  const res = await fetch(`${BN}${path}`, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`binance: ${res.status}`);
  return res.json();
}

const fromHl = (k) => ({ t: k.t, o: +k.o, h: +k.h, l: +k.l, c: +k.c, v: +k.v });
const fromBn = (k) => ({ t: k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] });

/** Finished four-hour bars, oldest first. The bar still forming is never included. */
export async function closedBars(symbol, count, now = Date.now()) {
  let bars;
  try {
    const startTime = now - (count + 1) * BAR_MS;
    bars = (await hyperliquid({ type: "candleSnapshot", req: { coin: symbol, interval: "4h", startTime, endTime: now } })).map(fromHl);
    if (!bars.length) throw new Error("no bars");
  } catch {
    bars = [];
    for (let end = now; bars.length < count; ) {
      const page = (await binance(`/klines?symbol=${symbol}USDT&interval=4h&limit=1000&endTime=${end}`)).map(fromBn);
      bars = [...page, ...bars];
      if (page.length < 1000) break;
      end = page[0].t - 1;
    }
  }
  return bars.filter((b) => b.t + BAR_MS <= now && b.c > 0).slice(-count);
}

/** Bitcoin over the past year, to compare results with. Null when it can't be had: a comparison is never worth a failed page. */
export const bitcoinYear = () =>
  cache.fetch("btc-year", () => closedBars("BTC", 2300), 30 * 60_000).catch((err) => (console.warn("[bars] Bitcoin's year:", err.message), null));

/** `{ SYMBOL: bars }`. Paced, because the free limits count how much history is asked for. */
export async function market(symbols, count, { gapMs = 0 } = {}) {
  const out = {};
  for (const s of symbols) {
    try {
      out[s] = await closedBars(s, count);
    } catch (err) {
      console.warn(`[bars] ${s}:`, err.message);
    }
    if (gapMs) await new Promise((r) => setTimeout(r, gapMs));
  }
  return out;
}

/**
 * `{ SYMBOL: { price, change_24h, volume_24h, funding, open_interest_usd } }` for
 * every listed coin. Funding is what buyers pay sellers each hour on futures: a
 * high value means the trade is crowded.
 */
export function listedCoins() {
  return cache.fetch("listed", async () => {
    try {
      const [meta, ctx] = await hyperliquid({ type: "metaAndAssetCtxs" }, 8000);
      const out = {};
      meta.universe.forEach((u, i) => {
        const c = ctx[i];
        const price = Number(c?.markPx);
        if (u.isDelisted || !(price > 0)) return;
        out[u.name] = {
          price,
          change_24h: Number(((price / Number(c.prevDayPx) - 1) * 100).toFixed(3)) || 0,
          volume_24h: Number(c.dayNtlVlm) || 0,
          funding: Number(c.funding) || 0,
          open_interest_usd: Number(c.openInterest) * price || 0,
        };
      });
      return out;
    } catch (err) {
      const rows = await binance(`/ticker/24hr?symbols=${encodeURIComponent(JSON.stringify(UNIVERSE.map((s) => `${s}USDT`)))}`).catch(() => {
        throw err;
      });
      return Object.fromEntries(rows.map((r) => [r.symbol.slice(0, -4), { price: +r.lastPrice, change_24h: +r.priceChangePercent, volume_24h: +r.quoteVolume, funding: 0, open_interest_usd: 0 }]));
    }
  }, 15_000);
}

/** Daily fear and greed, -0.5 (fear) to 0.5 (greed), as a function of time. Zero when unknown. */
export async function moodHistory(days = 0) {
  try {
    const rows = await cache.fetch(`mood:${days}`, async () => {
      const res = await fetch(`https://api.alternative.me/fng/?limit=${days}`, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error(`mood: ${res.status}`);
      return (await res.json()).data;
    }, 3600_000);
    const byDay = new Map(rows.map((r) => [Math.floor(Number(r.timestamp) / 86_400), Number(r.value) / 100 - 0.5]));
    const latest = Number(rows[0]?.value) / 100 - 0.5 || 0;
    return { latest, label: rows[0]?.value_classification ?? null, value: Number(rows[0]?.value) || null, at: (t) => byDay.get(Math.floor(t / 86_400_000)) ?? 0 };
  } catch (err) {
    console.warn("[bars] mood:", err.message);
    return { latest: 0, label: null, value: null, at: () => 0 };
  }
}
