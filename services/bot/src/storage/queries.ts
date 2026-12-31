import { getDb, saveDb } from "./db.js";

let _ready = false;

async function ensureReady() {
  if (!_ready) {
    await getDb();
    _ready = true;
  }
}

/** Execute a statement and return all rows. */
function all(db: any, sql: string, params: any[] = []) {
  const stmt = db.prepare(sql);
  try {
    const rows: any[] = [];
    let row;
    while ((row = stmt.get(params))) {
      rows.push(row);
    }
    return rows;
  } finally {
    stmt.free();
  }
}

/** Execute a statement and return the first row. */
function get(db: any, sql: string, params: any[] = []) {
  const stmt = db.prepare(sql);
  try {
    return stmt.get(params);
  } finally {
    stmt.free();
  }
}

/** Execute a write statement. */
function run(db: any, sql: string, params: any[] = []) {
  const stmt = db.prepare(sql);
  try {
    return stmt.run(params);
  } finally {
    stmt.free();
  }
}

/** Ensure a user row exists for this chat. */
export async function ensureUser(chatId: string, opts: {
  username?: string;
  firstName?: string;
  lastName?: string;
  languageCode?: string;
} = {}) {
  await ensureReady();
  const db = await getDb();
  const existing = get(db, "SELECT chat_id FROM users WHERE chat_id = ?", [chatId]);
  if (!existing) {
    run(
      db,
      `INSERT INTO users (chat_id, username, first_name, last_name, language_code)
       VALUES (?, ?, ?, ?, ?)`,
      [chatId, opts.username ?? null, opts.firstName ?? null, opts.lastName ?? null, opts.languageCode ?? null]
    );
    await saveDb();
  }
  return chatId;
}

/** Get a user's trading mode. */
export async function getUser(chatId: string) {
  await ensureReady();
  const db = await getDb();
  return get(db, "SELECT * FROM users WHERE chat_id = ?", [chatId]) as
    | { chat_id: string; trading_mode: string; username?: string | null; first_name?: string | null; last_name?: string | null }
    | undefined;
}

/** Set a user's trading mode (paper | live). */
export async function setTradingMode(chatId: string, mode: "paper" | "live") {
  await ensureUser(chatId);
  const db = await getDb();
  run(
    db,
    `UPDATE users SET trading_mode = ?, updated_at = datetime('now') WHERE chat_id = ?`,
    [mode, chatId]
  );
  await saveDb();
}

/** Upsert a wallet for a chat. */
export async function upsertWallet(chatId: string, wallet: {
  chain: string;
  label?: string;
  walletType: "cex" | "dex";
  address: string;
  hasApiKey?: boolean;
}) {
  await ensureUser(chatId);
  const db = await getDb();
  run(
    db,
    `INSERT INTO user_wallets (chat_id, chain, label, wallet_type, address, has_api_key)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(chat_id, chain, address) DO UPDATE SET
       label = COALESCE(excluded.label, user_wallets.label),
       wallet_type = excluded.wallet_type,
       has_api_key = excluded.has_api_key`,
    [chatId, wallet.chain, wallet.label ?? null, wallet.walletType, wallet.address, wallet.hasApiKey ? 1 : 0]
  );
  await saveDb();
}

/** List wallets for a chat. */
export async function listWallets(chatId: string) {
  await ensureReady();
  const db = await getDb();
  return all(
    db,
    `SELECT chain, label, wallet_type, address, has_api_key, created_at
     FROM user_wallets WHERE chat_id = ? ORDER BY created_at DESC`,
    [chatId]
  ) as Array<{ chain: string; label: string | null; wallet_type: "cex" | "dex"; address: string; has_api_key: number; created_at: string }>;
}

/** Get settings JSON for a chat. */
export async function getSettings(chatId: string) {
  await ensureReady();
  const db = await getDb();
  const row = get(db, "SELECT settings, encrypted_secrets FROM user_settings WHERE chat_id = ?", [chatId]) as { settings: string; encrypted_secrets: string } | undefined;
  if (!row) return { settings: {}, encryptedSecrets: {} };
  return {
    settings: JSON.parse(row.settings ?? "{}"),
    encryptedSecrets: JSON.parse(row.encrypted_secrets ?? "{}"),
  };
}

/** Upsert settings JSON for a chat. */
export async function setSettings(chatId: string, settings: Record<string, unknown>) {
  await ensureUser(chatId);
  const db = await getDb();
  const existing = get(db, "SELECT chat_id FROM user_settings WHERE chat_id = ?", [chatId]);
  if (existing) {
    run(db, `UPDATE user_settings SET settings = ?, updated_at = datetime('now') WHERE chat_id = ?`, [JSON.stringify(settings), chatId]);
  } else {
    run(db, `INSERT INTO user_settings (chat_id, settings, encrypted_secrets) VALUES (?, ?, '{}')`, [chatId, JSON.stringify(settings)]);
  }
  await saveDb();
}

/** Add a symbol to a chat's watchlist. */
export async function addToWatchlist(chatId: string, item: {
  symbol: string;
  name?: string;
  chain?: string;
  source?: string;
  address?: string;
}) {
  await ensureUser(chatId);
  const db = await getDb();
  run(
    db,
    `INSERT INTO watchlist (chat_id, symbol, name, chain, source, address)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(chat_id, symbol, chain) DO NOTHING`,
    [chatId, item.symbol.toUpperCase(), item.name ?? null, item.chain ?? "coingecko", item.source ?? "coingecko", item.address ?? null]
  );
  await saveDb();
}

/** List watchlist for a chat. */
export async function listWatchlist(chatId: string) {
  await ensureReady();
  const db = await getDb();
  return all(
    db,
    `SELECT symbol, name, chain, source, address, created_at
     FROM watchlist WHERE chat_id = ? ORDER BY created_at ASC`,
    [chatId]
  ) as Array<{ symbol: string; name: string | null; chain: string; source: string; address: string | null; created_at: string }>;
}

/** Remove from watchlist. */
export async function removeFromWatchlist(chatId: string, symbol: string, chain?: string) {
  await ensureReady();
  const db = await getDb();
  if (chain) {
    run(db, "DELETE FROM watchlist WHERE chat_id = ? AND symbol = ? AND chain = ?", [chatId, symbol.toUpperCase(), chain]);
  } else {
    run(db, "DELETE FROM watchlist WHERE chat_id = ? AND symbol = ?", [chatId, symbol.toUpperCase()]);
  }
  await saveDb();
}

/** Insert a row into any table. */
export async function insertRow(table: string, row: Record<string, unknown>) {
  await ensureReady();
  const db = await getDb();
  const columns = Object.keys(row).join(", ");
  const placeholders = Object.keys(row).map(() => "?").join(", ");
  const values = Object.values(row);
  run(db, `INSERT INTO ${table} (${columns}) VALUES (${placeholders})`, values);
  await saveDb();
}

