/**
 * Which blockchain a coin listed on exchanges lives on: Bitcoin, Solana, Arbitrum.
 *
 * From CoinGecko's free lists. Refreshed weekly and kept, because chains don't
 * change. A ticker shared by several coins means the largest one, and only when
 * its price agrees with the exchanges, so a coin is never given another's chain.
 */
import { config } from "../config.js";
import { TtlCache } from "../core/cache.js";
import { getJSON } from "../core/http.js";
import { CHAIN_PROFILES } from "../ml/chains.js";
import { loadState, saveState } from "../store.js";

const CG = "https://api.coingecko.com/api/v3";
const STATE = "home_chains";
const WEEK = 7 * 86_400_000;
const PAGES = 4;
/** The free plan allows only a handful of requests a minute. */
const GAP_MS = 13_000;

/** CoinGecko's ids for the chains Beast trades on, so each has one name across the app. */
const OURS = { "binance-smart-chain": "bsc", "arbitrum-one": "arbitrum", "polygon-pos": "polygon" };
/** Where the lists name a wrapped copy first, or nothing readable. */
const KNOWN = { BNB: "BNB Chain", ETH: "Ethereum", BTC: "Bitcoin", SOL: "Solana", AVAX: "Avalanche", POL: "Polygon", ARB: "Arbitrum", TRX: "Tron", XRP: "XRP Ledger", TON: "TON", STRK: "Starknet", OP: "Optimism", INJ: "Injective" };

/**
 * @param markets   coins, largest first: `{ id, symbol, name, current_price }`
 * @param list      `{ id, platforms: { chain: address } }`, the coin's main chain first
 * @param platforms `{ id, name, native_coin_id }`
 * @param prices    `{ SYMBOL: { price } }` on the exchanges
 * @returns `{ SYMBOL: "Solana" }`
 */
export function readHomes(markets, list, platforms, prices = {}) {
  const chains = new Map(platforms.map((p) => [p.id, p.name]));
  const own = Map.groupBy(platforms.filter((p) => p.native_coin_id), (p) => p.native_coin_id);
  const where = new Map(list.map((c) => [c.id, Object.keys(c.platforms ?? {}).filter(Boolean)]));
  const nameOf = (id) => CHAIN_PROFILES[OURS[id] ?? id]?.label ?? chains.get(id) ?? null;
  const out = {};
  for (const c of markets) {
    const symbol = String(c.symbol).toUpperCase();
    if (out[symbol] || !where.has(c.id)) continue;
    const seen = prices[symbol]?.price;
    if (seen && !(Math.abs(c.current_price / seen - 1) < 0.2)) continue;
    const on = where.get(c.id);
    // A chain's own coin belongs to it, wherever copies exist. The names must match: small chains also use coins that are not theirs.
    const word = String(c.name).toLowerCase().split(/[\s-]/)[0];
    const pays = (own.get(c.id) ?? []).find((p) => p.name.toLowerCase().includes(word));
    const home = KNOWN[symbol] ?? (!on.length ? c.name : pays ? nameOf(pays.id) : nameOf(on[0]));
    if (home) out[symbol] = home;
  }
  return out;
}

/** Refresh the list when it is a week old. Needs about a minute, because the free service is slow to allow more. */
export async function updateHomes({ now = Date.now(), prices = {}, get = getJSON, gapMs = GAP_MS } = {}) {
  const old = await loadState(STATE);
  if (old && now - old.at < WEEK) return { kept: Object.keys(old.of).length };
  const opts = { retries: 0, timeoutMs: 20_000, headers: config.coingeckoKey ? { "x-cg-demo-api-key": config.coingeckoKey } : {} };
  const ask = async (path, first) => {
    if (!first) await new Promise((r) => setTimeout(r, gapMs));
    return get(`${CG}${path}`, opts);
  };
  const list = await ask("/coins/list?include_platform=true", true);
  const platforms = await ask("/asset_platforms");
  const markets = [];
  for (let page = 1; page <= PAGES; page++) markets.push(...(await ask(`/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=${page}`)));
  const of = readHomes(markets, list, platforms, prices);
  if (!of.BTC) throw new Error("the coin list came back empty");
  await saveState(STATE, { at: now, of });
  cache.clear();
  return { found: Object.keys(of).length };
}

const cache = new TtlCache({ max: 1, staleMs: WEEK, name: "homes" });
const homes = () => cache.fetch("homes", async () => ({ ...KNOWN, ...(await loadState(STATE))?.of }), 10 * 60_000).catch(() => KNOWN);

const listedRow = (r) => (r.chain === "cex" || !r.chain || r.chain === "coingecko" || r.chain === "binance") && !r.address && r.source !== "dexscreener";

/** Adds `home_chain` to coins known from exchanges. On-chain coins already name theirs. */
export async function withHome(rows) {
  if (!Array.isArray(rows) || !rows.some(listedRow)) return rows;
  const of = await homes();
  return rows.map((r) => (listedRow(r) && of[r.symbol] ? { ...r, home_chain: of[r.symbol] } : r));
}
