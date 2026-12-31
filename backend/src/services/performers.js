/**
 * Top performers, and the coins users pick from them for the AI to trade.
 *
 * Only coins the strategies can really trade are offered: exchange coins with a
 * live price and enough trading, and on-chain coins with a deep enough pool.
 * Showing anything else would invite picks that never lead to a trade.
 */
import { TtlCache } from "../core/cache.js";
import { getJSON } from "../core/http.js";
import { profileFor, CHAIN_PROFILES } from "../ml/chains.js";
import { findRows } from "../store.js";
import { UNIVERSE, listedCoins } from "./bars.js";
import { cleanName } from "./clean.js";
import { allMovers, pairByAddress } from "./data.js";
import { isTokenAddress } from "./onchain/chains.js";

export const WINDOWS = ["24h", "7d"];
/** Below this much trading a day, a purchase moves the price against itself. */
const MIN_VOLUME_USD = 1_000_000;
/** One user's picks, and everybody's together. Each extra coin lengthens the scan. */
export const MAX_PICKS = 20;
const MAX_EXTRA = 30;

const STABLE = /^(USD.*|.*USD|DAI|FRAX|EUR.*|TUSD|PAX|PAXG|XAUT|ERC20)$/;
const cache = new TtlCache({ max: 20, staleMs: 3600_000, name: "performers" });

/** `{ SYMBOL: { name, price, change_7d } }`, largest coin first when a ticker is shared. Free and keyless. */
function weekly() {
  return cache.fetch("weekly", async () => {
    let rows;
    try {
      rows = (await getJSON("https://api.coinpaprika.com/v1/tickers", { timeoutMs: 12_000, retries: 0 }))
        .map((r) => ({ symbol: r.symbol, name: r.name, rank: r.rank, price: r.quotes?.USD?.price, change_7d: r.quotes?.USD?.percent_change_7d }));
    } catch {
      const pages = await Promise.all([0, 100, 200, 300].map((s) => getJSON(`https://api.coinlore.net/api/tickers/?start=${s}&limit=100`, { timeoutMs: 8000, retries: 0 })));
      rows = pages.flatMap((p) => p.data).map((r) => ({ symbol: r.symbol, name: r.name, rank: r.rank, price: r.price_usd, change_7d: r.percent_change_7d }));
    }
    const out = {};
    for (const r of rows.filter((x) => x.rank > 0).sort((a, b) => a.rank - b.rank)) {
      out[r.symbol] ??= { name: cleanName(r.name), price: Number(r.price), change_7d: Number(r.change_7d) };
    }
    if (!Object.keys(out).length) throw new Error("no weekly changes");
    return out;
  }, 10 * 60_000);
}

/** Every exchange coin the strategies can trade. */
async function tradable() {
  const [listed, week] = await Promise.all([listedCoins(), weekly().catch((err) => (console.warn("[performers] weekly:", err.message), {}))]);
  return Object.entries(listed)
    .filter(([s, c]) => /^[A-Z0-9]+$/.test(s) && !STABLE.test(s) && c.volume_24h >= MIN_VOLUME_USD)
    .map(([symbol, c]) => {
      // Two coins can share a ticker. If the prices disagree, it is not the same coin.
      const w = week[symbol] && Math.abs(week[symbol].price / c.price - 1) < 0.1 ? week[symbol] : null;
      return {
        symbol, name: w?.name ?? symbol, chain: "coingecko", source: "exchange", address: null,
        price_usd: c.price, change_24h: c.change_24h, change_7d: Number.isFinite(w?.change_7d) ? w.change_7d : null,
        volume_h24: c.volume_24h, by_default: UNIVERSE.includes(symbol),
      };
    });
}

const isDex = (chain) => CHAIN_PROFILES[chain]?.kind === "dex";

/** The biggest risers over a day or a week. On-chain coins have no weekly figure, so they appear under 24h only. */
export async function performers(window = "24h", limit = 12) {
  const key = window === "7d" ? "change_7d" : "change_24h";
  const best = (rows) => rows.filter((t) => t[key] > 0).sort((a, b) => b[key] - a[key]).slice(0, limit);
  const [listed, moving] = await Promise.all([tradable(), window === "24h" ? allMovers(60).catch(() => []) : []]);
  return {
    window,
    exchange: best(listed),
    onchain: best(moving.filter((t) => isDex(t.chain) && isTokenAddress(t.chain, t.address) && !STABLE.test(t.symbol) && t.liquidity_usd >= profileFor(t.chain).minLiquidityUsd)),
  };
}

/** Exchange coins matching a search, so "bitcoin" finds Bitcoin and not only its on-chain copies. */
export async function searchListed(q) {
  const want = q.toUpperCase();
  return (await tradable())
    .filter((t) => t.symbol.startsWith(want) || t.name.toUpperCase().startsWith(want))
    .sort((a, b) => (b.symbol === want) - (a.symbol === want) || b.volume_h24 - a.volume_h24)
    .slice(0, 6);
}

/* ── picks ────────────────────────────────────────────────────────────────── */

export const isListed = (row) => !row.address && (!row.chain || row.chain === "coingecko" || row.chain === "binance");

/** Why the AI could not trade this coin, or null when it can. */
export async function pickProblem({ symbol, chain, address }) {
  if (isListed({ chain, address })) {
    return (await tradable()).some((t) => t.symbol === symbol) ? null : `Beast can't trade ${symbol}: it is not on the exchanges we use, or too little of it is traded.`;
  }
  if (!isDex(chain)) return "Beast can't trade coins on that chain yet.";
  if (!isTokenAddress(chain, address)) return "That coin's address is missing or wrong, so Beast can't be sure which coin it is.";
  const pair = await pairByAddress(chain, address);
  if (!(pair?.price_usd > 0)) return `We couldn't find a price for ${symbol}.`;
  const floor = profileFor(chain).minLiquidityUsd;
  return pair.liquidity_usd >= floor ? null : `Too little money is in ${symbol}'s pool to sell again safely. Beast needs at least $${floor.toLocaleString("en-US")}.`;
}

/** Coins users picked beyond the standard list, most wanted first: `{ listed: [symbol], onchain: [{ chain, address }] }`. */
export async function pickedCoins() {
  const count = new Map();
  for (const w of await findRows("watchlist", { trade: true }, { limit: 1000 })) {
    const listed = isListed(w);
    if (listed && UNIVERSE.includes(w.symbol)) continue;
    if (!listed && !isTokenAddress(w.chain, w.address)) continue;
    const key = listed ? w.symbol : `${w.chain}:${w.address}`;
    const hit = count.get(key) ?? { listed, symbol: w.symbol, chain: w.chain, address: w.address, users: 0 };
    hit.users++;
    count.set(key, hit);
  }
  const all = [...count.values()].sort((a, b) => b.users - a.users);
  return {
    listed: all.filter((c) => c.listed).slice(0, MAX_EXTRA).map((c) => c.symbol),
    onchain: all.filter((c) => !c.listed).slice(0, MAX_EXTRA).map(({ chain, address }) => ({ chain, address })),
  };
}

/** Which of the lab's trades this user wants: their own picks, and Beast's unless they said "only mine". */
export async function choiceOf(deviceId, settings) {
  const rows = await findRows("watchlist", { device_id: deviceId, trade: true }, { limit: 100 });
  const symbols = new Set(rows.filter(isListed).map((r) => r.symbol));
  const tokens = new Set(rows.filter((r) => !isListed(r)).map((r) => `${r.chain}:${r.address}`));
  const onlyMine = settings?.only_my_coins === true;
  return {
    onlyMine,
    size: rows.length,
    wants(pick) {
      const mine = pick.chain === "cex" ? symbols.has(pick.symbol) : tokens.has(`${pick.chain}:${pick.token_mint}`);
      // A coin the lab looked at only because somebody else picked it is that person's choice.
      return mine || (!onlyMine && !pick.evidence?.picked);
    },
  };
}
