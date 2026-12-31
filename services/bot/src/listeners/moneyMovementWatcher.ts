/**
 * Money movement watcher — tracks token flows (exchange deposits/withdrawals,
 * bridge transfers, large wallet movements) and emits z-score alerts when
 * 1h flow deviates >3σ from 24h baseline.
 *
 * Data comes from whale_flows and CEX whale webhooks. Observation only —
 * never a direct trade trigger, but feeds executor pre-filters.
 */

import { getDb, saveDb } from "../storage/db.js";

export interface MoneyMovement {
  symbol: string;
  chain: string;
  side: "inflow" | "outflow" | "transfer" | "bridge";
  amount_usd: number;
  token_amount?: number;
  tx_hash: string;
  from_address?: string;
  to_address?: string;
  source: "helius" | "alchemy" | "cex";
  ts: string;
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

/** Record a money movement. */
export async function recordMovement(m: MoneyMovement) {
  await ensureReady();
  const db = await getDb();
  run(
    db,
    `INSERT INTO money_movements (symbol, chain, side, amount_usd, token_amount, tx_hash, from_address, to_address, source, ts)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      m.symbol,
      m.chain,
      m.side,
      m.amount_usd,
      m.token_amount ?? null,
      m.tx_hash,
      m.from_address ?? null,
      m.to_address ?? null,
      m.source,
      m.ts,
    ],
  );
  await saveDb();
}

/** Compute z-score for 1h inflow vs 24h baseline for a symbol. */
export async function movementZScore(symbol: string, chain: string) {
  await ensureReady();
  const db = await getDb();
  const now = Date.now();
  const oneHourAgo = new Date(now - 60 * 60 * 1000).toISOString();
  const twentyFourHoursAgo = new Date(now - 24 * 60 * 60 * 1000).toISOString();

  const recentInflow = all(
    db,
    `SELECT SUM(amount_usd) as total FROM money_movements
     WHERE symbol = ? AND chain = ? AND side = 'inflow' AND ts >= ?`,
    [symbol, chain, oneHourAgo],
  );
  const recentInflowTotal = Number((recentInflow[0]?.total ?? 0));

  const baselineRows = all(
    db,
    `SELECT amount_usd FROM money_movements
     WHERE symbol = ? AND chain = ? AND side = 'inflow' AND ts >= ?`,
    [symbol, chain, twentyFourHoursAgo],
  );
  const baseline = baselineRows.map((r: any) => Number(r.amount_usd)).filter((n: number) => Number.isFinite(n));

  if (baseline.length < 3) return { zScore: null, recentInflowTotal, baselineCount: baseline.length };

  const mean = baseline.reduce((a: number, b: number) => a + b, 0) / baseline.length;
  const variance = baseline.reduce((a: number, b: number) => a + Math.pow(b - mean, 2), 0) / baseline.length;
  const stdDev = Math.sqrt(variance);

  if (stdDev === 0) return { zScore: null, recentInflowTotal, baselineCount: baseline.length };

  const zScore = (recentInflowTotal - mean) / stdDev;
  return { zScore, recentInflowTotal, baselineCount: baseline.length };
}

/** Check if a symbol has anomalous money movement (>3σ). */
export async function isAnomalousMovement(symbol: string, chain: string) {
  const result = await movementZScore(symbol, chain);
  return {
    anomalous: result.zScore !== null && Math.abs(result.zScore) > 3,
    zScore: result.zScore,
    recentInflowTotal: result.recentInflowTotal,
    baselineCount: result.baselineCount,
  };
}
