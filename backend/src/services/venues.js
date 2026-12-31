/**
 * What OKX, Coinbase, Binance futures and CoinGecko publish for free, in the
 * app's own shapes. No keys, except an optional free one for CoinGecko.
 *
 * Each source is used for what it does best:
 *   OKX        large trades, open futures bets, futures fees, live prices
 *   Coinbase   large trades by mostly American buyers, in real dollars
 *   Binance    open futures bets, futures fees, futures prices (spot trades are in marketflow.js)
 *   CoinGecko  the 100 largest coins at once, to see whether the whole market is moving
 */
import { config } from "../config.js";
import { TtlCache } from "../core/cache.js";
import { getJSON } from "../core/http.js";
import { loadState, saveState } from "../store.js";

const OKX = "https://www.okx.com/api/v5";
const CB = "https://api.exchange.coinbase.com";
const FAPI = "https://fapi.binance.com/fapi/v1";
const CG = "https://api.coingecko.com/api/v3";
const quick = { timeoutMs: 6000, retries: 0 };
const HOUR = 3600_000;

const cache = new TtlCache({ max: 20, staleMs: 0, name: "venues" });
export const forgetVenues = () => cache.clear();

async function okx(path) {
  const j = await getJSON(`${OKX}${path}`, quick);
  if (j?.code !== "0") throw new Error(`okx: ${j?.msg || j?.code || "unexpected answer"}`);
  return j.data;
}

/* ── large trades, as `{ id, side, price, amount, ts }` ───────────────────── */

export const readOkxTrades = (rows) => rows.map((t) => ({ id: t.tradeId, side: t.side, price: +t.px, amount: +t.sz, ts: +t.ts }));

/** Coinbase reports the side of the order that was waiting, so the one who acted did the opposite. */
export const readCoinbaseTrades = (rows) => rows.map((t) => ({ id: t.trade_id, side: t.side === "buy" ? "sell" : "buy", price: +t.price, amount: +t.size, ts: Date.parse(t.time) }));

export const TRADES = {
  okx: async (symbol) => readOkxTrades(await okx(`/market/trades?instId=${symbol}-USDT&limit=500`)),
  coinbase: async (symbol) => readCoinbaseTrades(await getJSON(`${CB}/products/${symbol}-USD/trades?limit=1000`, quick)),
};

/* ── futures ──────────────────────────────────────────────────────────────── */

/** `{ SYMBOL: hourly fee }`. Exchanges charge every 1, 4 or 8 hours, so all are put on one scale. */
export function readOkxFunding(rows) {
  const out = {};
  for (const r of rows) {
    const [symbol, quote, type] = String(r.instId).split("-");
    const hours = (Number(r.nextFundingTime) - Number(r.fundingTime)) / HOUR;
    const rate = Number(r.fundingRate);
    if (quote === "USDT" && type === "SWAP" && r.fundingRate !== "" && Number.isFinite(rate)) out[symbol] = rate / (hours > 0 && hours <= 24 ? hours : 8);
  }
  return out;
}

export function readBinanceFutures(rows, intervals = []) {
  const hours = new Map(intervals.map((i) => [i.symbol, Number(i.fundingIntervalHours)]));
  const out = { funding: {}, prices: {} };
  for (const r of rows) {
    if (!r.symbol?.endsWith("USDT")) continue;
    const symbol = r.symbol.slice(0, -4);
    if (r.lastFundingRate !== "" && Number.isFinite(+r.lastFundingRate)) out.funding[symbol] = +r.lastFundingRate / (hours.get(r.symbol) || 8);
    if (+r.markPrice > 0) out.prices[symbol] = +r.markPrice;
  }
  return out;
}

const readOkxPrices = (rows) => Object.fromEntries(rows.filter((r) => r.instId.endsWith("-USDT") && +r.last > 0).map((r) => [r.instId.slice(0, -5), +r.last]));

/** Fees and live prices on the other exchanges. A source that does not answer is simply left out. */
export function otherExchanges() {
  return cache.fetch("others", async () => {
    const intervals = cache.fetch("intervals", () => getJSON(`${FAPI}/fundingInfo`, quick), 6 * HOUR).catch(() => []);
    const [fees, prices, bn] = await Promise.allSettled([
      okx("/public/funding-rate?instId=ANY").then(readOkxFunding),
      okx("/market/tickers?instType=SPOT").then(readOkxPrices),
      getJSON(`${FAPI}/premiumIndex`, quick).then(async (r) => readBinanceFutures(r, await intervals)),
    ]);
    return {
      funding: [fees.value, bn.value?.funding].filter(Boolean),
      prices: [prices.value, bn.value?.prices].filter(Boolean),
    };
  }, 45_000);
}

/** Open futures bets in coins: `{ SYMBOL: { coins, price } }` per exchange that answers. */
export async function openInterest(symbols, prices) {
  const read = {
    okx: async () => Object.fromEntries((await okx("/public/open-interest?instType=SWAP")).filter((r) => r.instId.endsWith("-USDT-SWAP")).map((r) => [r.instId.split("-")[0], +r.oiCcy])),
    binance: async () => Object.fromEntries((await Promise.all(symbols.map((s) => getJSON(`${FAPI}/openInterest?symbol=${s}USDT`, quick).then((r) => [s, +r.openInterest]).catch(() => null)))).filter(Boolean)),
  };
  const out = {};
  await Promise.all(Object.entries(read).map(async ([venue, fn]) => {
    const coins = await fn().catch((err) => (console.warn(`[venues] ${venue} open bets:`, err.message), {}));
    const kept = symbols.filter((s) => coins[s] > 0 && prices[s] > 0).map((s) => [s, { coins: coins[s], price: prices[s] }]);
    if (kept.length) out[venue] = Object.fromEntries(kept);
  }));
  return out;
}

/* ── the whole market ─────────────────────────────────────────────────────── */

const PEGGED = /usd|eur|dai|steth|wbtc|weth|cbbtc/i;

/** How many of the largest coins are up today. Coins that only copy another price are left out. */
export function breadthOf(rows) {
  const moves = rows.filter((c) => !PEGGED.test(c.symbol) && Number.isFinite(c.price_change_percentage_24h)).map((c) => c.price_change_percentage_24h);
  return moves.length >= 30 ? { up: moves.filter((m) => m > 0).length, of: moves.length } : null;
}

/** Shared by every server through the database, so the free 10,000 calls a month are never exceeded. */
export function breadth(now = Date.now()) {
  return cache.fetch("breadth", async () => {
    const last = await loadState("market_breadth");
    if (last && now - last.at < 10 * 60_000) return last.value;
    await saveState("market_breadth", { at: now, value: last && now - last.at < HOUR ? last.value : null });
    const headers = config.coingeckoKey ? { "x-cg-demo-api-key": config.coingeckoKey } : {};
    const value = breadthOf(await getJSON(`${CG}/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=100`, { ...quick, headers }));
    await saveState("market_breadth", { at: now, value });
    return value;
  }, 60_000);
}
