import { getDb, saveDb } from "./db.js";

async function ensureReady() {
  await getDb();
}

export async function ensureUser(chatId: string, opts: {
  username?: string;
  firstName?: string;
  lastName?: string;
  languageCode?: string;
} = {}) {
  await ensureReady();
  const db = await getDb();
  if (!db) return chatId;

  const { data: existing } = await db
    .from("users")
    .select("chat_id")
    .eq("chat_id", chatId)
    .single();

  if (!existing) {
    await db.from("users").insert({
      chat_id: chatId,
      username: opts.username ?? null,
      first_name: opts.firstName ?? null,
      last_name: opts.lastName ?? null,
      language_code: opts.languageCode ?? null,
      trading_mode: "paper",
      min_confidence: 70,
      auto_trade: false,
      notify_on_signals: true,
      notify_on_whales: true,
      max_position_size_usd: 100,
      preferred_chains: ["solana", "ethereum"],
    });
  }
  return chatId;
}

export async function getUser(chatId: string) {
  const db = await getDb();
  if (!db) return undefined;
  const { data } = await db
    .from("users")
    .select("*")
    .eq("chat_id", chatId)
    .single();
  return data;
}

export async function setTradingMode(chatId: string, mode: "paper" | "live") {
  await ensureUser(chatId);
  const db = await getDb();
  if (!db) return;
  await db.from("users").update({ trading_mode: mode }).eq("chat_id", chatId);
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
  if (!db) return;

  const existing = await db
    .from("user_wallets")
    .select("id")
    .eq("chat_id", chatId)
    .eq("chain", wallet.chain)
    .eq("address", wallet.address)
    .single();

  if (existing.data) {
    await db.from("user_wallets").update({
      label: wallet.label ?? existing.data.label,
      wallet_type: wallet.walletType,
      has_api_key: wallet.hasApiKey ? 1 : 0,
    }).eq("id", existing.data.id);
  } else {
    await db.from("user_wallets").insert({
      chat_id: chatId,
      chain: wallet.chain,
      label: wallet.label ?? null,
      wallet_type: wallet.walletType,
      address: wallet.address,
      has_api_key: wallet.hasApiKey ? 1 : 0,
    });
  }
}

export async function listWallets(chatId: string) {
  const db = await getDb();
  if (!db) return [];
  const { data } = await db
    .from("user_wallets")
    .select("*")
    .eq("chat_id", chatId)
    .order("created_at", { ascending: false });
  return data ?? [];
}

export async function getSettings(chatId: string) {
  const db = await getDb();
  if (!db) return { settings: {}, encryptedSecrets: {} };
  const { data } = await db
    .from("user_settings")
    .select("settings, encrypted_secrets")
    .eq("chat_id", chatId)
    .single();
  if (!data) return { settings: {}, encryptedSecrets: {} };
  return {
    settings: JSON.parse(data.settings ?? "{}"),
    encryptedSecrets: JSON.parse(data.encrypted_secrets ?? "{}"),
  };
}

export async function setSettings(chatId: string, settings: Record<string, unknown>) {
  await ensureUser(chatId);
  const db = await getDb();
  if (!db) return;
  const existing = await db.from("user_settings").select("chat_id").eq("chat_id", chatId).single();
  if (existing.data) {
    await db.from("user_settings").update({ settings: JSON.stringify(settings) }).eq("chat_id", chatId);
  } else {
    await db.from("user_settings").insert({
      chatId,
      settings: JSON.stringify(settings),
      encrypted_secrets: "{}",
    });
  }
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
  if (!db) return;

  const existing = await db
    .from("watchlist")
    .select("id")
    .eq("chat_id", chatId)
    .eq("symbol", item.symbol.toUpperCase())
    .eq("chain", item.chain ?? "coingecko")
    .single();

  if (!existing.data) {
    await db.from("watchlist").insert({
      chatId,
      symbol: item.symbol.toUpperCase(),
      name: item.name ?? null,
      chain: item.chain ?? "coingecko",
      source: item.source ?? "coingecko",
      address: item.address ?? null,
    });
  }
}

export async function listWatchlist(chatId: string) {
  const db = await getDb();
  if (!db) return [];
  const { data } = await db
    .from("watchlist")
    .select("*")
    .eq("chat_id", chatId)
    .order("created_at", { ascending: false });
  return data ?? [];
}

export async function removeFromWatchlist(chatId: string, symbol: string, chain?: string) {
  const db = await getDb();
  if (!db) return;
  if (chain) {
    await db.from("watchlist").delete().eq("chat_id", chatId).eq("symbol", symbol.toUpperCase()).eq("chain", chain);
  } else {
    await db.from("watchlist").delete().eq("chat_id", chatId).eq("symbol", symbol.toUpperCase());
  }
}

export async function insertRow(table: string, row: Record<string, unknown>) {
  await ensureReady();
  const db = await getDb();
  if (!db) return;
  await db.from(table).insert(row);
}

export async function listCollection(table: string, chatId: string, orderBy?: string) {
  await ensureReady();
  const db = await getDb();
  if (!db) return [];
  const query = db.from(table).select("*").eq("chat_id", chatId);
  if (orderBy) {
    const [col, dir] = orderBy.split(".");
    query.order(col, { ascending: dir === "asc" });
  }
  const { data } = await query;
  return data ?? [];
}

export { getDb };