/**
 * Large movements across exchanges, DEX pools and wallets, in one shape.
 *
 * Every source here is free. Binance's public data host, DexScreener,
 * GeckoTerminal and a public Ethereum node need no key; Solana wallet flows need a free Helius key
 * and are simply absent without one.
 *
 * These are observations. A big print is not evidence of where price goes next,
 * so nothing here places a trade; it feeds the UI, alerts and the signal list.
 */
import { config } from "../config.js";
import { getJSON } from "../core/http.js";
import { findRows, insertNew, insertRows, loadState, saveState } from "../store.js";
import { fetchTopPairs, MIN_POOL_LIQUIDITY_USD, rankAndFilter } from "./dexwatch.js";
import { collectOnce as collectWhaleFlows } from "./whalewatch.js";

const BN = "https://data-api.binance.vision/api/v3";
const ETH_RPC = process.env.ETH_RPC_URL || "https://ethereum-rpc.publicnode.com";

export const CEX_SYMBOLS = (process.env.FLOW_SYMBOLS || "BTC,ETH,SOL,BNB,XRP,DOGE,LINK,AVAX").split(",").map((s) => s.trim().toUpperCase());
export const DEX_FLOW_CHAINS = ["solana", "base", "ethereum", "bsc", "arbitrum"];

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
      } catch (err) {
        console.warn(`[flow] ${symbol}:`, err.message);
      }
    }),
  );
  await saveState("cex_cursor", cursor);
  return rows;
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
const GT_NETWORK = { ethereum: "eth" };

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
    const { m5 = {}, h24 = {} } = a.transactions ?? {};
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
  const lists = await Promise.all(
    DEX_FLOW_CHAINS.flatMap((c) => [
      trendingPools(c).catch((err) => (console.warn(`[flow] trending ${c}:`, err.message), [])),
      fetchTopPairs(c, { limit: 20 }).catch(() => []),
    ]),
  );
  // Both feeds can list one pool. Keep the first, so it is recorded once.
  const byPool = new Map();
  for (const p of lists.flat()) {
    const key = `${p.chain}:${String(p.pair_address).toLowerCase()}`;
    if (!byPool.has(key)) byPool.set(key, p);
  }
  const pairs = [...byPool.values()];
  if (pairs.length) await insertRows("dex_snapshots", pairs.map((p) => ({ ...p, ts })));
  return pairs.map((p) => dexSpike(p)).filter(Boolean);
}

/* ── wallets ──────────────────────────────────────────────────────────────── */

const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const STABLES = {
  "0xdac17f958d2ee523a2206206994597c13d831ec7": "USDT",
  "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48": "USDC",
};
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

export function parseStableTransfers(logs, floor = STABLE_FLOOR, now = Date.now()) {
  const out = [];
  for (const l of logs) {
    const symbol = STABLES[l.address?.toLowerCase()];
    if (!symbol || l.topics?.length !== 3 || !/^0x[0-9a-f]+$/i.test(l.data)) continue;
    const usd = Number(BigInt(l.data)) / 1e6;
    if (usd < floor) continue;
    const from = `0x${l.topics[1].slice(26)}`.toLowerCase();
    const to = `0x${l.topics[2].slice(26)}`.toLowerCase();
    const [src, dst] = [EXCHANGE_WALLETS[from] ?? null, EXCHANGE_WALLETS[to] ?? null];
    if (src && src === dst) continue; // an exchange moving its own funds
    out.push(
      row({
        kind: "whale_transfer",
        symbol,
        chain: "ethereum",
        side: dst && !src ? "inflow" : src && !dst ? "outflow" : "transfer",
        amount_usd: usd,
        token_amount: usd,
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
    { fromBlock: `0x${from.toString(16)}`, toBlock: `0x${head.toString(16)}`, address: Object.keys(STABLES), topics: [TRANSFER] },
  ]);
  const rows = parseStableTransfers(logs);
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

const FEEDS = { cex: cexFlow, dex: dexFlow, ethereum: ethereumFlow, solana: solanaFlow };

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
  const fresh = await insertNew("money_movements", lists.flat(), ["source", "tx_hash"]);
  return { fresh, stored: fresh.length, errors };
}

export async function recentMovements({ kind, symbol, limit = 100 } = {}) {
  const where = { ...(kind ? { kind } : {}), ...(symbol ? { symbol } : {}) };
  return findRows("money_movements", where, { order: "ts.desc", limit });
}
