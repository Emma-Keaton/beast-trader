/**
 * Large movements across exchanges, DEX pools and wallets, in one shape.
 *
 * Every source here is free. Binance, OKX, Coinbase, Gate.io, Hyperliquid,
 * DexScreener, GeckoTerminal and a public Ethereum node need no key; Solana
 * wallet flows need a free Helius key and are simply absent without one.
 *
 * Nothing here places a trade. `evidence.js` adds the movements up per coin, and
 * the strategies, the signal reader and the user all see the result.
 */
import { config } from "../config.js";
import { getJSON } from "../core/http.js";
import { findRows, insertNew, insertRows, loadState, saveState } from "../store.js";
import { fetchTopPairs, MIN_POOL_LIQUIDITY_USD, rankAndFilter } from "./dexwatch.js";
import { collectOnce as collectWhaleFlows } from "./whalewatch.js";
import { UNIVERSE, listedCoins } from "./bars.js";
import { TRADES, openInterest } from "./venues.js";
import { withHome } from "./homechain.js";
import { priceMove, strongest } from "./movers.js";

const BN = "https://data-api.binance.vision/api/v3";
const ETH_RPC = process.env.ETH_RPC_URL || "https://ethereum-rpc.publicnode.com";

export const CEX_SYMBOLS = (process.env.FLOW_SYMBOLS || UNIVERSE.join(",")).split(",").map((s) => s.trim().toUpperCase());
export const DEX_FLOW_CHAINS = ["solana", "base", "ethereum", "bsc", "arbitrum", "polygon", "avalanche"];

/** Smallest single exchange order worth recording. Deep books need a higher bar. */
const PRINT_FLOOR = { BTC: 500_000, ETH: 300_000 };
const PRINT_DEFAULT = 100_000;
const STABLE_FLOOR = 1_000_000;

/** One movement row. Every row has every key: bulk inserts require it. */
const row = (r) => ({
  token_amount: null,
  from_address: null,
  to_address: null,
  detail: null,
  ...r,
  amount_usd: Number(r.amount_usd.toFixed(2)),
});

/* ── exchanges ────────────────────────────────────────────────────────────── */

/** Large single orders. `m` is "buyer was resting", so the seller was the aggressor. */
export function parsePrints(symbol, trades, floor = PRINT_FLOOR[symbol] ?? PRINT_DEFAULT) {
  return trades
    .map((t) => ({ t, usd: Number(t.p) * Number(t.q) }))
    .filter(({ usd }) => usd >= floor)
    .map(({ t, usd }) =>
      row({
        kind: "cex_trade",
        symbol,
        chain: "cex",
        side: t.m ? "sell" : "buy",
        amount_usd: usd,
        token_amount: Number(t.q),
        tx_hash: `${symbol}:${t.a}`,
        source: "binance",
        detail: { price: Number(t.p) },
        ts: new Date(t.T).toISOString(),
      }),
    );
}

/**
 * A burst in the last closed five-minute candle.
 *
 * Median and MAD rather than mean and deviation: one earlier spike inflates a
 * deviation enough to hide the next one.
 */
export function detectSpike(symbol, klines, now = Date.now()) {
  const closed = klines.filter((k) => k[6] < now);
  if (closed.length < 20) return null;
  const last = closed.at(-1);
  const base = closed.slice(0, -1).map((k) => Number(k[7])).sort((a, b) => a - b);
  const mid = (a) => a[Math.floor(a.length / 2)];
  const median = mid(base);
  const mad = mid(base.map((v) => Math.abs(v - median)).sort((a, b) => a - b)) || median * 0.1;
  const volume = Number(last[7]);
  const score = (volume - median) / (1.4826 * mad);
  if (!(score > 6) || volume < 3 * median) return null;
  const buyShare = Number(last[10]) / volume;
  return row({
    kind: "cex_spike",
    symbol,
    chain: "cex",
    side: buyShare >= 0.5 ? "buy" : "sell",
    amount_usd: volume,
    tx_hash: `${symbol}:5m:${last[0]}`,
    source: "binance",
    detail: {
      times_normal: Number((volume / median).toFixed(1)),
      buy_share: Number(buyShare.toFixed(3)),
      price_change_pct: Number(((Number(last[4]) / Number(last[1]) - 1) * 100).toFixed(2)),
    },
    ts: new Date(last[6]).toISOString(),
  });
}

async function cexFlow() {
  const cursor = (await loadState("cex_cursor")) ?? {};
  const rows = [];
  let problem = null;
  let answered = 0;
  await Promise.all(
    CEX_SYMBOLS.map(async (symbol) => {
      try {
        const pair = `${symbol}USDT`;
        // Continue from the last trade seen. Bounded pages: after a long gap we
        // take the most recent trades instead of crawling through the backlog.
        let batch = await getJSON(`${BN}/aggTrades?symbol=${pair}&limit=1000`, { timeoutMs: 6000, retries: 1 });
        const newest = batch.at(-1)?.a;
        const seen = cursor[symbol];
        for (let page = 0; seen && page < 3 && batch[0]?.a > seen + 1; page++) {
          const from = Math.max(seen + 1, batch[0].a - 1000);
          const older = await getJSON(`${BN}/aggTrades?symbol=${pair}&fromId=${from}&limit=${batch[0].a - from}`, { timeoutMs: 6000, retries: 1 });
          if (!older.length) break;
          batch = [...older, ...batch];
        }
        rows.push(...parsePrints(symbol, seen ? batch.filter((t) => t.a > seen) : batch));
        const spike = detectSpike(symbol, await getJSON(`${BN}/klines?symbol=${pair}&interval=5m&limit=100`, { timeoutMs: 6000, retries: 1 }));
        if (spike) rows.push(spike);
        if (newest) cursor[symbol] = newest;
        answered++;
      } catch (err) {
        problem = err.message;
        console.warn(`[flow] ${symbol}:`, err.message);
      }
    }),
  );
  // Nothing at all is a source being down, and must be reported as that.
  if (!answered) throw new Error(problem ?? "no answer");
  await saveState("cex_cursor", cursor);
  return rows;
}

/** Large single orders on Gate.io, so one exchange being quiet or blocked is not the whole picture. */
export function parseGatePrints(symbol, trades, floor = PRINT_FLOOR[symbol] ?? PRINT_DEFAULT) {
  return trades
    .map((t) => ({ t, usd: Number(t.price) * Number(t.amount) }))
    .filter(({ usd }) => usd >= floor)
    .map(({ t, usd }) =>
      row({
        kind: "cex_trade", symbol, chain: "cex", side: t.side === "sell" ? "sell" : "buy", amount_usd: usd, token_amount: Number(t.amount),
        tx_hash: `${symbol}:${t.id}`, source: "gate", detail: { price: Number(t.price) }, ts: new Date(Number(t.create_time_ms)).toISOString(),
      }),
    );
}

/** Large single orders from any exchange read by `venues.js`. */
export const parseVenuePrints = (source, symbol, trades, floor = PRINT_FLOOR[symbol] ?? PRINT_DEFAULT) =>
  trades.filter((t) => t.price * t.amount >= floor && t.ts > 0).map((t) =>
    row({
      kind: "cex_trade", symbol, chain: "cex", side: t.side === "sell" ? "sell" : "buy", amount_usd: t.price * t.amount, token_amount: t.amount,
      tx_hash: `${symbol}:${t.id}`, source, detail: { price: t.price }, ts: new Date(t.ts).toISOString(),
    }),
  );

/** Coins an exchange does not list, so they are not asked for every minute. */
const unlisted = new Set();

async function venueFlow(venue) {
  let answered = 0;
  let problem = null;
  const lists = await Promise.all(CEX_SYMBOLS.filter((s) => !unlisted.has(`${venue}:${s}`)).map(async (s) => {
    try {
      const rows = parseVenuePrints(venue, s, await TRADES[venue](s));
      answered++;
      return rows;
    } catch (err) {
      if (err.status === 404 || /doesn.t exist/i.test(err.message)) unlisted.add(`${venue}:${s}`);
      else problem = err.message;
      return [];
    }
  }));
  if (!answered) throw new Error(problem ?? "no answer");
  return lists.flat();
}

async function gateFlow() {
  let answered = 0;
  const lists = await Promise.all(
    CEX_SYMBOLS.map((s) =>
      getJSON(`https://api.gateio.ws/api/v4/spot/trades?currency_pair=${s}_USDT&limit=1000`, { timeoutMs: 9000, retries: 0 })
        .then((t) => (answered++, parseGatePrints(s, t)))
        .catch((err) => (console.warn(`[flow] gate ${s}:`, err.message), [])),
    ),
  );
  if (!answered) throw new Error("no answer");
  return lists.flat();
}

const BETS_EVERY_MS = 3600_000;

/**
 * Futures traders opening a lot of new positions within an hour. The price
 * change over the same hour says which side was pushing.
 */
export function openBets(before, now, at = Date.now(), source = "hyperliquid") {
  const out = [];
  for (const [symbol, c] of Object.entries(now)) {
    const was = before[symbol];
    if (!was || !(was.price > 0)) continue;
    // Compared in coins, or a price rise alone would look like new positions.
    const added = (c.coins - was.coins) * c.price;
    const share = added / (was.coins * c.price);
    if (!(added >= 5_000_000) || share < 0.05) continue;
    const move = c.price / was.price - 1;
    out.push(row({
      kind: "open_bets", symbol, chain: "cex", side: move >= 0 ? "buy" : "sell", amount_usd: added, tx_hash: `${symbol}:${Math.floor(at / BETS_EVERY_MS)}`,
      source, detail: { grew_pct: Number((share * 100).toFixed(1)), price_change_pct: Number((move * 100).toFixed(2)) }, ts: new Date(at).toISOString(),
    }));
  }
  return out;
}

async function futuresFlow() {
  const last = await loadState("bets_cursor");
  if (last && Date.now() - last.at < BETS_EVERY_MS) return [];
  const listed = await listedCoins();
  const prices = Object.fromEntries(Object.entries(listed).map(([s, c]) => [s, c.price]));
  const venues = {
    hyperliquid: Object.fromEntries(Object.entries(listed).filter(([, c]) => c.open_interest_usd > 0).map(([s, c]) => [s, { price: c.price, coins: c.open_interest_usd / c.price }])),
    ...(await openInterest(CEX_SYMBOLS, prices)),
  };
  await saveState("bets_cursor", { at: Date.now(), venues });
  // After a long gap the change says nothing about one hour.
  if (!last?.venues || Date.now() - last.at > 2 * BETS_EVERY_MS) return [];
  return Object.entries(venues).flatMap(([v, now]) => openBets(last.venues[v] ?? {}, now, Date.now(), v));
}

/* ── DEX pools ────────────────────────────────────────────────────────────── */

/** A pool whose last five minutes ran far above its own hourly pace. */
export function dexSpike(pair, now = Date.now()) {
  const v = pair.raw?.volume ?? {};
  const m5 = Number(v.m5);
  const pace = Number(v.h1) / 12;
  if (!(m5 >= 50_000) || !(pace > 0) || m5 < 3 * pace) return null;
  const tx = pair.raw?.txns?.m5 ?? {};
  const move = Number(pair.price_change_5m) || 0;
  const side = move !== 0 ? (move > 0 ? "buy" : "sell") : Number(tx.buys) >= Number(tx.sells) ? "buy" : "sell";
  return row({
    kind: "dex_spike",
    symbol: pair.symbol,
    chain: pair.chain,
    side,
    amount_usd: m5,
    tx_hash: `${pair.pair_address}:${Math.floor(now / 300_000)}`,
    to_address: pair.address,
    source: pair.source ?? "dexscreener",
    detail: { times_normal: Number((m5 / pace).toFixed(1)), price_change_pct: move, liquidity_usd: pair.liquidity_usd, buys: tx.buys ?? null, sells: tx.sells ?? null },
    ts: new Date(now).toISOString(),
  });
}

const GT = "https://api.geckoterminal.com/api/v2/networks";
const GT_NETWORK = { ethereum: "eth", polygon: "polygon_pos", avalanche: "avax" };

/**
 * GeckoTerminal's trending pools in the shared snapshot shape.
 *
 * DexScreener's keyless API only offers text search, which finds a handful of
 * active pools outside Solana. This feed ranks by real activity on each chain.
 */
export function parseTrendingPools(json, chain) {
  const out = [];
  for (const { attributes: a, relationships: r } of json?.data ?? []) {
    const price = Number(a?.base_token_price_usd);
    const address = r?.base_token?.data?.id?.replace(/^[^_]+_/, "");
    const symbol = String(a?.name ?? "").split(" / ")[0].trim().toUpperCase();
    if (!(price > 0) || !address || !/^[A-Z0-9$._-]{1,20}$/.test(symbol)) continue;
    const num = (v) => (v == null || !Number.isFinite(Number(v)) ? null : Number(v));
    const { m5 = {}, h1 = {}, h24 = {} } = a.transactions ?? {};
    out.push({
      symbol,
      address,
      chain,
      dex_id: r.dex?.data?.id ?? null,
      pair_address: a.address,
      price_usd: price,
      liquidity_usd: num(a.reserve_in_usd),
      volume_usd: num(a.volume_usd?.h24),
      price_change_5m: num(a.price_change_percentage?.m5),
      price_change_1h: num(a.price_change_percentage?.h1),
      price_change_24h: num(a.price_change_percentage?.h24),
      buys: h24.buys ?? null,
      sells: h24.sells ?? null,
      buys_1h: h1.buys ?? null,
      sells_1h: h1.sells ?? null,
      source: "geckoterminal",
      raw: { volume: { m5: num(a.volume_usd?.m5), h1: num(a.volume_usd?.h1) }, txns: { m5: { buys: m5.buys, sells: m5.sells } } },
    });
  }
  return rankAndFilter(out, { limit: 20, minLiquidityUsd: MIN_POOL_LIQUIDITY_USD[chain] ?? 100_000 });
}

async function trendingPools(chain) {
  return parseTrendingPools(await getJSON(`${GT}/${GT_NETWORK[chain] ?? chain}/trending_pools`, { retries: 1 }), chain);
}

/** Snapshot pools on each chain for training, and report the unusual ones. */
async function dexFlow() {
  const ts = new Date().toISOString();
  // The trending feed allows about six requests a minute, so its chains are read in turn.
  // Any faster and the last ones are refused on every run.
  const trendingLists = (async () => {
    const out = [];
    for (const c of DEX_FLOW_CHAINS) {
      out.push(await trendingPools(c).catch((err) => (console.warn(`[flow] trending ${c}:`, err.message), [])));
      if (c !== DEX_FLOW_CHAINS.at(-1)) await new Promise((r) => setTimeout(r, 10_500));
    }
    return out;
  })();
  const topLists = Promise.all(DEX_FLOW_CHAINS.map((c) => fetchTopPairs(c, { limit: 20 }).catch(() => [])));
  const lists = [...(await trendingLists), ...(await topLists)];
  // Both feeds can list one pool. Keep the first, so it is recorded once.
  const byPool = new Map();
  for (const p of lists.flat()) {
    const key = `${p.chain}:${String(p.pair_address).toLowerCase()}`;
    if (!byPool.has(key)) byPool.set(key, p);
  }
  const pairs = [...byPool.values()];
  // Each chain may fail alone. All of them failing is an outage, and must show as one.
  if (!pairs.length) throw new Error("no pool data from any chain");
  await insertRows("dex_snapshots", pairs.map((p) => ({ ...p, ts })));
  const moves = pairs.map((p) => priceMove({
    symbol: p.symbol, chain: p.chain, address: p.address, pool: p.pair_address, price: p.price_usd, volume: p.volume_usd,
    liquidity: p.liquidity_usd, change_1h: p.price_change_1h, change_24h: p.price_change_24h,
  })).filter(Boolean);
  return [...pairs.map((p) => dexSpike(p)).filter(Boolean), ...strongest(moves)];
}

/** Exchange coins that rose or fell a lot in a day. */
async function moverFlow() {
  const moves = Object.entries(await listedCoins())
    .filter(([s]) => /^[A-Z0-9]+$/.test(s))
    .map(([symbol, c]) => priceMove({ symbol, chain: "cex", price: c.price, volume: c.volume_24h, change_24h: c.change_24h }))
    .filter(Boolean);
  return strongest(moves, { up: 6, down: 3 });
}

/* ── wallets ──────────────────────────────────────────────────────────────── */

const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const STABLES = {
  "0xdac17f958d2ee523a2206206994597c13d831ec7": "USDT",
  "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48": "USDC",
};
/** Coins whose arrival at an exchange, or departure, says something about their own price. */
const TOKENS = {
  "0x2260fac5e5542a773aa44fbcfedf7c193bc2c599": { symbol: "BTC", decimals: 8 },
  "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2": { symbol: "ETH", decimals: 18 },
  "0x514910771af9ca656af840dff83e8264ecf986ca": { symbol: "LINK", decimals: 18 },
  "0x1f9840a85d5af5bf1d1762f925bdaddc4201f984": { symbol: "UNI", decimals: 18 },
  "0x7fc66500c84a76ad7e9c93437bfc5ac33e2ddae9": { symbol: "AAVE", decimals: 18 },
};
const TOKEN_FLOOR = 250_000;

/** Publicly labelled exchange hot wallets. Incomplete by nature: unlisted ones read as plain transfers. */
const EXCHANGE_WALLETS = {
  "0x28c6c06298d514db089934071355e5743bf21d60": "Binance",
  "0x21a31ee1afc51d94c2efccaa2092ad1028285549": "Binance",
  "0xdfd5293d8e347dfe59e90efd55b2956a1343963d": "Binance",
  "0xa9d1e08c7793af67e9d92fe308d5697fb81d3e43": "Coinbase",
  "0x267be1c1d684f78cb4f6a176c4911b741e4ffdc0": "Kraken",
  "0x6cc5f688a315f3dc28a7781717a9a798a59fda7b": "OKX",
  "0xf89d7b9c864f589bbf53a82105107622b35eaa40": "Bybit",
};

/** @param prices `{ SYMBOL: { price } }`; without a price a coin is left out */
export function parseStableTransfers(logs, floor = STABLE_FLOOR, now = Date.now(), prices = {}) {
  const out = [];
  for (const l of logs) {
    const token = TOKENS[l.address?.toLowerCase()];
    const symbol = token?.symbol ?? STABLES[l.address?.toLowerCase()];
    if (!symbol || l.topics?.length !== 3 || !/^0x[0-9a-f]+$/i.test(l.data)) continue;
    const amount = Number(BigInt(l.data)) / 10 ** (token?.decimals ?? 6);
    const usd = token ? amount * (prices[symbol]?.price ?? 0) : amount;
    if (!(usd >= (token ? TOKEN_FLOOR : floor))) continue;
    const from = `0x${l.topics[1].slice(26)}`.toLowerCase();
    const to = `0x${l.topics[2].slice(26)}`.toLowerCase();
    const [src, dst] = [EXCHANGE_WALLETS[from] ?? null, EXCHANGE_WALLETS[to] ?? null];
    if (src && src === dst) continue; // an exchange moving its own funds
    if (token && !src === !dst) continue; // mostly trading contracts passing coins around
    out.push(
      row({
        kind: "whale_transfer",
        symbol,
        chain: "ethereum",
        side: dst && !src ? "inflow" : src && !dst ? "outflow" : "transfer",
        amount_usd: usd,
        token_amount: amount,
        tx_hash: `${l.transactionHash}:${Number(l.logIndex)}`,
        from_address: from,
        to_address: to,
        source: "ethereum",
        detail: { from_label: src, to_label: dst },
        ts: new Date(l.blockTimestamp ? Number(l.blockTimestamp) * 1000 : now).toISOString(),
      }),
    );
  }
  return out;
}

async function rpc(method, params) {
  const res = await fetch(ETH_RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(8000),
  });
  const json = await res.json();
  if (json.error) throw new Error(json.error.message);
  return json.result;
}

async function ethereumFlow() {
  const head = Number(await rpc("eth_blockNumber", []));
  const seen = await loadState("eth_cursor");
  // ~12s blocks. After downtime, skip ahead rather than request a huge range.
  const from = Math.max((seen ?? head - 5) + 1, head - 50);
  if (from > head) return [];
  const logs = await rpc("eth_getLogs", [
    { fromBlock: `0x${from.toString(16)}`, toBlock: `0x${head.toString(16)}`, address: [...Object.keys(STABLES), ...Object.keys(TOKENS)], topics: [TRANSFER] },
  ]);
  const rows = parseStableTransfers(logs, STABLE_FLOOR, Date.now(), await listedCoins().catch(() => ({})));
  await saveState("eth_cursor", head);
  return rows;
}

const SOLANA_EVERY_MS = 10 * 60_000;

/** Solana flows come from the existing collector, which owns its credit budget. */
async function solanaFlow() {
  if (!config.heliusApiKey) return [];
  const last = (await loadState("helius_last")) ?? 0;
  if (Date.now() - last < SOLANA_EVERY_MS) return [];
  await saveState("helius_last", Date.now());
  const fresh = [];
  await collectWhaleFlows({
    persist: async (rows) => {
      fresh.push(...rows);
      return insertRows("whale_flows", rows);
    },
  });
  return fresh.map((f, i) =>
    row({
      kind: "whale_transfer",
      symbol: f.symbol,
      chain: f.chain,
      side: f.side === "unknown" ? "transfer" : f.side,
      amount_usd: f.amount_usd,
      token_amount: f.token_amount,
      tx_hash: `${f.tx_signature}:${f.symbol}:${f.side}:${i}`,
      from_address: f.wallet,
      source: "helius",
      ts: f.ts,
    }),
  );
}

/* ── one pass ─────────────────────────────────────────────────────────────── */

const FEEDS = { cex: cexFlow, okx: () => venueFlow("okx"), coinbase: () => venueFlow("coinbase"), gate: gateFlow, movers: moverFlow, futures: futuresFlow, dex: dexFlow, ethereum: ethereumFlow, solana: solanaFlow };

/**
 * Collect the named feeds and return only movements not seen before.
 * One feed failing never blocks another; failures are reported, not hidden.
 */
export async function collectFlow(feeds = Object.keys(FEEDS)) {
  const errors = {};
  const lists = await Promise.all(
    feeds.map((f) =>
      FEEDS[f]().catch((err) => {
        errors[f] = err.message;
        console.warn(`[flow] ${f} failed:`, err.message);
        return [];
      }),
    ),
  );
  await saveHealth(feeds, errors).catch((err) => console.warn("[flow] source status not saved:", err.message));
  const fresh = await insertNew("money_movements", lists.flat(), ["source", "tx_hash"]);
  return { fresh, stored: fresh.length, errors };
}

/** When each source last answered, so a blocked one is noticed instead of missing silently. */
async function saveHealth(feeds, errors) {
  const at = new Date().toISOString();
  // One key per job: two jobs saving one record would undo each other.
  const key = `source_health:${feeds.includes("dex") ? "dex" : "flow"}`;
  const old = (await loadState(key)) ?? {};
  await saveState(key, { ...old, ...Object.fromEntries(feeds.map((f) => [f, { ok_at: errors[f] ? (old[f]?.ok_at ?? null) : at, error: errors[f] ?? null }])) });
}

const FEED_NAMES = { cex: "Binance", okx: "OKX", coinbase: "Coinbase", gate: "Gate.io", futures: "Futures", dex: "On-chain pools", ethereum: "Ethereum wallets", solana: "Solana wallets" };

export async function sourceHealth(now = Date.now()) {
  const [flow, dex] = await Promise.all([loadState("source_health:flow"), loadState("source_health:dex")]);
  const seen = { ...flow, ...dex };
  return Object.entries(FEED_NAMES)
    .filter(([id]) => id !== "solana" || config.heliusApiKey)
    .map(([id, name]) => ({ id, name, ok: Boolean(seen[id]?.ok_at) && now - Date.parse(seen[id].ok_at) < 30 * 60_000, last: seen[id]?.ok_at ?? null }));
}

const MOVES = ["cex_move", "dex_move"];
const ALL_KINDS = [...MOVES, "cex_trade", "open_bets", "cex_spike", "dex_spike", "whale_transfer"];

/** The latest moves. Wallet transfers outnumber everything else, so without a kind each gets its own share. */
export async function recentMovements({ kind, symbol, limit = 100 } = {}) {
  const ask = (k, n) => findRows("money_movements", { kind: k, ...(symbol ? { symbol } : {}) }, { order: "ts.desc", limit: n });
  const kinds = kind === "movers" ? MOVES : kind ? [kind] : ALL_KINDS;
  const lists = await Promise.all(kinds.map((k) => ask(k, kinds.length > 1 ? Math.ceil(limit / (k === "whale_transfer" ? 15 : 6)) : limit)));
  return withHome(lists.flat().sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts)).slice(0, limit));
}
