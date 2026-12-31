import { getDb, saveDb } from "./db.js";

let _ready = false;

async function ensureReady() {
  if (!_ready) {
    await getDb();
    _ready = true;
  }
}

async function all(sql: string, params: any[] = []): Promise<any[]> {
  const db = await getDb();
  if (!db) return [];
  const result = await db.execute(sql, params);
  return result.rows;
}

async function get(sql: string, params: any[] = []) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.execute(sql, params);
  return result.rows[0] ?? undefined;
}

async function run(sql: string, params: any[] = []) {
  const db = await getDb();
  if (!db) return;
  await db.execute(sql, params);
}

export async function ensureUser(chatId: string, opts: {
  username?: string;
  firstName?: string;
  lastName?: string;
  languageCode?: string;
} = {}) {
  await ensureReady();
  const existing = await get("SELECT chat_id FROM users WHERE chat_id = ?", [chatId]);
  if (!existing) {
    await run(
      `INSERT INTO users (chat_id, username, first_name, last_name, language_code)
       VALUES (?, ?, ?, ?, ?)`,
      [chatId, opts.username ?? null, opts.firstName ?? null, opts.lastName ?? null, opts.languageCode ?? null]
    );
    await saveDb();
  }
  return chatId;
}

export async function getUser(chatId: string) {
  await ensureReady();
  const db = await getDb();
  const row = await get("SELECT * FROM users WHERE chat_id = ?", [chatId]) as
    | { chat_id: string; trading_mode: string; username?: string | null; first_name?: string | null; last_name?: string | null }
    | undefined;
  return row;
}

export async function setTradingMode(chatId: string, mode: "paper" | "live") {
  await ensureUser(chatId);
  const db = await getDb();
  await run(
    `UPDATE users SET trading_mode = ?, updated_at = datetime('now') WHERE chat_id = ?`,
    [mode, chatId]
  );
  await saveDb();
}

export async function upsertWallet(chatId: string, wallet: {
  chain: string;
  label?: string;
  walletType: "cex" | "dex";
  address: string;
  hasApiKey?: boolean;
}) {
  await ensureUser(chatId);
  const db = await getDb();
  await run(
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

export async function listWallets(chatId: string) {
  await ensureReady();
  const db = await getDb();
  return await all(
    `SELECT chain, label, wallet_type, address, has_api_key, created_at
     FROM user_wallets WHERE chat_id = ? ORDER BY created_at DESC`,
    [chatId]
  ) as Array<{ chain: string; label: string | null; wallet_type: "cex" | "dex"; address: string; has_api_key: number; created_at: string }>;
}

export async function getSettings(chatId: string) {
  await ensureReady();
  const db = await getDb();
  const row = await get("SELECT settings, encrypted_secrets FROM user_settings WHERE chat_id = ?", [chatId]) as { settings: string; encrypted_secrets: string } | undefined;
  if (!row) return { settings: {}, encryptedSecrets: {} };
  return {
    settings: JSON.parse(row.settings ?? "{}"),
    encryptedSecrets: JSON.parse(row.encrypted_secrets ?? "{}"),
  };
}

export async function setSettings(chatId: string, settings: Record<string, unknown>) {
  await ensureUser(chatId);
  const db = await getDb();
  const existing = await get("SELECT chat_id FROM user_settings WHERE chat_id = ?", [chatId]);
  if (existing) {
    await run(`UPDATE user_settings SET settings = ?, updated_at = datetime('now') WHERE chat_id = ?`, [JSON.stringify(settings), chatId]);
  } else {
    await run(`INSERT INTO user_settings (chat_id, settings, encrypted_secrets) VALUES (?, ?, '{}')`, [chatId, JSON.stringify(settings)]);
  }
  await saveDb();
}

export async function addToWatchlist(chatId: string, item: {
  symbol: string;
  name?: string;
  chain?: string;
  source?: string;
  address?: string;
}) {
  await ensureUser(chatId);
  const db = await getDb();
  await run(
    `INSERT INTO watchlist (chat_id, symbol, name, chain, source, address)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(chat_id, symbol, chain) DO NOTHING`,
    [chatId, item.symbol.toUpperCase(), item.name ?? null, item.chain ?? "coingecko", item.source ?? "coingecko", item.address ?? null]
  );
  await saveDb();
}

export async function listWatchlist(chatId: string) {
  await ensureReady();
  const db = await getDb();
  return await all(
    `SELECT symbol, name, chain, source, address, created_at
     FROM watchlist WHERE chat_id = ? ORDER BY created_at ASC`,
    [chatId]
  ) as Array<{ symbol: string; name: string | null; chain: string; source: string; address: string | null; created_at: string }>;
}

export async function removeFromWatchlist(chatId: string, symbol: string, chain?: string) {
  await ensureReady();
  const db = await getDb();
  if (chain) {
    await run("DELETE FROM watchlist WHERE chat_id = ? AND symbol = ? AND chain = ?", [chatId, symbol.toUpperCase(), chain]);
  } else {
    await run("DELETE FROM watchlist WHERE chat_id = ? AND symbol = ?", [chatId, symbol.toUpperCase()]);
  }
  await saveDb();
}

export async function insertRow(table: string, row: Record<string, unknown>) {
  await ensureReady();
  const db = await getDb();
  const columns = Object.keys(row).join(", ");
  const placeholders = Object.keys(row).map(() => "?").join(", ");
  const values = Object.values(row);
  await run(`INSERT INTO ${table} (${columns}) VALUES (${placeholders})`, values);
  await saveDb();
}