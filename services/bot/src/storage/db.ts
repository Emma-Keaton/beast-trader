import path from "node:path";
import fs from "node:fs";
import initSqlJs from "sql.js";
const initSqlJsFn: any = initSqlJs as any;
const SqlJsDatabase: any = (initSqlJs as any).Database;

const __dirname = path.resolve();

export const SQLITE_PATH =
  process.env.SQLITE_PATH ??
  path.join(__dirname, "data", "beast-trader.sqlite");

const WASM_PATH = path.join(
  __dirname,
  "node_modules",
  "sql.js",
  "dist",
  "sql-wasm.wasm"
);

let _sql: any = null;
let _db: any = null;

console.log("DB_MODULE_LOADING");
console.log("DB_MODULE_EXPORTS_GETDB:", typeof getDb);
console.log("DB_MODULE_EXPORTS_SAVEDB:", typeof saveDb);

function ensureDir(dbPath: string) {
  const dir = path.dirname(dbPath);
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    /* directory may already exist */
  }
}

export async function getDb(): Promise<any> {
  if (_db) return _db;
  _sql = await initSqlJsFn({ locateFile: () => WASM_PATH });

  ensureDir(SQLITE_PATH);
  if (!_sql) throw new Error("SQL.js not initialized");
  let db: any;
  try {
    const data = fs.readFileSync(SQLITE_PATH);
    db = new _sql.Database(data);
  } catch {
    db = new _sql.Database();
  }

  // ── Batch 1: identity & wallets ──
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chat_id TEXT NOT NULL UNIQUE,
      username TEXT,
      first_name TEXT,
      last_name TEXT,
      language_code TEXT,
      trading_mode TEXT DEFAULT 'paper',
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS user_wallets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chat_id TEXT NOT NULL,
      chain TEXT NOT NULL,
      label TEXT,
      wallet_type TEXT NOT NULL,
      address TEXT NOT NULL,
      has_api_key INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')),
      UNIQUE (chat_id, chain, address)
    );

    CREATE TABLE IF NOT EXISTS user_settings (
      chat_id TEXT PRIMARY KEY,
      settings TEXT NOT NULL DEFAULT '{}',
      encrypted_secrets TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS watchlist (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chat_id TEXT NOT NULL,
      symbol TEXT NOT NULL,
      name TEXT,
      chain TEXT DEFAULT 'coingecko',
      source TEXT DEFAULT 'coingecko',
      address TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      UNIQUE (chat_id, symbol, chain)
    );
  `);

  // ── Batch 2: orders & research ──
  db.exec(`
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chat_id TEXT NOT NULL,
      symbol TEXT NOT NULL,
      chain TEXT,
      venue TEXT,
      side TEXT,
      qty NUMERIC,
      notional_usd NUMERIC,
      limit_price NUMERIC,
      stop_loss NUMERIC,
      take_profit NUMERIC,
      confidence NUMERIC,
      rationale TEXT,
      mode TEXT,
      status TEXT,
      filled_price NUMERIC,
      filled_at TEXT,
      pnl_usd NUMERIC,
      note TEXT,
      probability NUMERIC,
      model TEXT,
      features TEXT,
      features_version TEXT,
      exit_price NUMERIC,
      pnl_pct NUMERIC,
      due_at TEXT,
      settled_at TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS research_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chat_id TEXT NOT NULL,
      token TEXT NOT NULL,
      data_json TEXT NOT NULL,
      signal TEXT,
      confidence NUMERIC,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS paper_calls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chat_id TEXT NOT NULL,
      symbol TEXT NOT NULL,
      side TEXT,
      confidence NUMERIC,
      probability NUMERIC,
      model TEXT,
      entry_price NUMERIC,
      exit_price NUMERIC,
      return_pct NUMERIC,
      buy_hold_pct NUMERIC,
      beaten_market INTEGER DEFAULT 0,
      won INTEGER DEFAULT 0,
      features TEXT,
      opened_at TEXT,
      due_at TEXT,
      settled_at TEXT,
      status TEXT DEFAULT 'open',
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS proposals (
      id TEXT PRIMARY KEY,
      chat_id TEXT NOT NULL,
      symbol TEXT NOT NULL,
      side TEXT NOT NULL,
      amount NUMERIC,
      notional_usd NUMERIC,
      limit_price NUMERIC,
      venue TEXT,
      status TEXT NOT NULL DEFAULT 'pending_signature',
      rationale TEXT,
      signature TEXT,
      venue_order_id TEXT,
      note TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      expires_at TEXT NOT NULL,
      decided_at TEXT
    );
  `);

  // ── Batch 3: models, DEX, whale, money, tracking ──
  db.exec(`
    CREATE TABLE IF NOT EXISTS model_registry (
      id TEXT PRIMARY KEY,
      role TEXT NOT NULL,
      payload TEXT NOT NULL,
      label TEXT,
      parent TEXT,
      track_record TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS dex_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      symbol TEXT NOT NULL,
      chain TEXT NOT NULL,
      ts TEXT NOT NULL,
      liquidity_usd NUMERIC,
      volume_usd NUMERIC,
      price_change_5m NUMERIC,
      price_change_1h NUMERIC,
      price_change_24h NUMERIC,
      buys INTEGER,
      sells INTEGER,
      price_usd NUMERIC,
      raw TEXT,
      pair_address TEXT,
      dex_id TEXT,
      quote_volume_usd NUMERIC,
      source TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS whale_flows (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      wallet TEXT NOT NULL,
      symbol TEXT,
      chain TEXT NOT NULL,
      ts TEXT NOT NULL,
      side TEXT,
      amount_usd NUMERIC,
      token_amount NUMERIC,
      tx_signature TEXT,
      raw TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS whale_profiles (
      wallet TEXT PRIMARY KEY,
      chain TEXT NOT NULL,
      first_seen TEXT,
      last_seen TEXT,
      trades INTEGER DEFAULT 0,
      net_usd NUMERIC DEFAULT 0,
      tokens_seen INTEGER DEFAULT 0,
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS money_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      symbol TEXT NOT NULL,
      chain TEXT NOT NULL,
      side TEXT NOT NULL,
      amount_usd NUMERIC NOT NULL,
      token_amount NUMERIC,
      tx_hash TEXT NOT NULL,
      from_address TEXT,
      to_address TEXT,
      source TEXT NOT NULL,
      ts TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS top_performers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chain TEXT NOT NULL,
      symbol TEXT NOT NULL,
      score NUMERIC NOT NULL,
      volume_24h NUMERIC,
      price_change_24h NUMERIC,
      liquidity_usd NUMERIC,
      whale_buy_pressure NUMERIC,
      updated_at TEXT DEFAULT (datetime('now')),
      UNIQUE (chain, symbol)
    );

    CREATE TABLE IF NOT EXISTS top_traders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      wallet TEXT NOT NULL,
      chain TEXT NOT NULL,
      total_flow_usd NUMERIC DEFAULT 0,
      smart_money_score NUMERIC DEFAULT 0,
      tokens_seen INTEGER DEFAULT 0,
      last_active TEXT,
      updated_at TEXT DEFAULT (datetime('now')),
      UNIQUE (wallet, chain)
    );

    CREATE TABLE IF NOT EXISTS daily_summaries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chat_id TEXT NOT NULL,
      summary_date TEXT NOT NULL,
      pnl_usd NUMERIC DEFAULT 0,
      trades INTEGER DEFAULT 0,
      wins INTEGER DEFAULT 0,
      win_rate NUMERIC,
      top_trade TEXT,
      bottom_trade TEXT,
      whale_activity TEXT,
      model_edge NUMERIC,
      payload TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      UNIQUE (chat_id, summary_date)
    );

    CREATE INDEX IF NOT EXISTS idx_orders_chat_created ON orders (chat_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_status ON orders (status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_paper_calls_chat ON paper_calls (chat_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_paper_calls_settled ON paper_calls (status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_watchlist_chat ON watchlist (chat_id);
    CREATE INDEX IF NOT EXISTS idx_wallets_chat ON user_wallets (chat_id);
    CREATE INDEX IF NOT EXISTS idx_whale_flows_wallet_ts ON whale_flows (wallet, ts DESC);
    CREATE INDEX IF NOT EXISTS idx_whale_flows_symbol_ts ON whale_flows (symbol, ts DESC);
    CREATE INDEX IF NOT EXISTS idx_money_movements_symbol_ts ON money_movements (symbol, ts DESC);
    CREATE INDEX IF NOT EXISTS idx_daily_summaries_chat_date ON daily_summaries (chat_id, summary_date);
  `);

  _db = db;
  return db;
}

export async function saveDb() {
  if (!_db) return;
  const data = _db.export();
  fs.writeFileSync(SQLITE_PATH, Buffer.from(data));
}
