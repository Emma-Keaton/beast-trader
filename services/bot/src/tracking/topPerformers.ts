/**
 * Top performers tracker — per-chain token ranking by volume, price change,
 * liquidity, and whale buy pressure. Observation only — feeds /scan and
 * executor pre-filters, never a direct trade trigger.
 */

import { getDb, saveDb } from "../storage/db.js";

export interface TopPerformer {
  chain: string;
  symbol: string;
  score: number;
  volume_24h?: number;
  price_change_24h?: number;
  liquidity_usd?: number;
  whale_buy_pressure?: number;
}

function all(db: any, sql: string, params: any[] = []) {
  const stmt = db.prepare(sql);
  try {
    return stmt.all(params);
  } finally {
    stmt.free();
  }
}

function run(db: any, sql: string, params: any[] = []) {
  const stmt = db.prepare(sql);
  try {
    return stmt.run(params);
  } finally {
    stmt.free();
  }
}

let _ready = false;
async function ensureReady() {
  if (!_ready) {
    await getDb();
    _ready = true;
  }
}

/** Upsert top performers for a chain. Replaces existing rows for that chain. */
export async function updateTopPerformers(chain: string, performers: TopPerformer[]) {
  await ensureReady();
  const db = await getDb();
  // Remove existing rows for this chain
  run(db, `DELETE FROM top_performers WHERE chain = ?`, [chain]);

  for (const p of performers) {
    run(
      db,
      `INSERT INTO top_performers (chain, symbol, score, volume_24h, price_change_24h, liquidity_usd, whale_buy_pressure, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(chain, symbol) DO UPDATE SET
         score = excluded.score,
         volume_24h = excluded.volume_24h,
         price_change_24h = excluded.price_change_24h,
         liquidity_usd = excluded.liquidity_usd,
         whale_buy_pressure = excluded.whale_buy_pressure,
         updated_at = datetime('now')`,
      [p.chain, p.symbol, p.score, p.volume_24h ?? null, p.price_change_24h ?? null, p.liquidity_usd ?? null, p.whale_buy_pressure ?? null],
    );
  }
  await saveDb();
}

/** Get top performers for a chain, ordered by score desc. */
export async function getTopPerformers(chain: string, limit = 20) {
  await ensureReady();
  const db = await getDb();
  return all(
    db,
    `SELECT symbol, score, volume_24h, price_change_24h, liquidity_usd, whale_buy_pressure, updated_at
     FROM top_performers WHERE chain = ? ORDER BY score DESC LIMIT ?`,
    [chain, limit],
  ) as Array<{
    symbol: string;
    score: number;
    volume_24h: number | null;
    price_change_24h: number | null;
    liquidity_usd: number | null;
    whale_buy_pressure: number | null;
    updated_at: string;
  }>;
}

/** Compute a composite score from raw metrics. */
export function computeScore(opts: {
  volume24h: number;
  priceChange24h: number;
  liquidityUsd: number;
  whaleBuyPressure: number;
}): number {
  // Normalize and weight: volume (30%), price change (25%), liquidity (25%), whale pressure (20%)
  const volScore = Math.min(Math.log10(Math.max(opts.volume24h, 1)) / 8, 1); // cap at 100M
  const priceScore = Math.max(0, Math.min(1, (opts.priceChange24h + 20) / 40)); // -20% to +20%
  const liqScore = Math.min(Math.log10(Math.max(opts.liquidityUsd, 1)) / 6, 1); // cap at 1M
  const whaleScore = Math.max(0, Math.min(1, (opts.whaleBuyPressure + 1) / 2)); // -1 to +1

  return Number((volScore * 30 + priceScore * 25 + liqScore * 25 + whaleScore * 20).toFixed(1));
}
