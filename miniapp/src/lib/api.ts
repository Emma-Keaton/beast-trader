/**
 * API client for the Beast-Trader Mini App.
 * Calls the Express backend (same process as the bot) via /api/* endpoints.
 */

const API_BASE = import.meta.env.VITE_API_URL ?? "";

async function request(path: string, opts: RequestInit = {}) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(opts.headers as Record<string, string>),
  };
  const res = await fetch(`${API_BASE}${path}`, {
    ...opts,
    headers,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `Request failed (${res.status})` }));
    throw new Error(err?.error ?? "Request failed");
  }
  return res.json();
}

export const api = {
  me: (chatId: string) => request(`/api/me?chat_id=${encodeURIComponent(chatId)}`),
  setMode: (chatId: string, mode: "paper" | "live") =>
    request("/api/mode", {
      method: "POST",
      body: JSON.stringify({ chat_id: chatId, mode }),
    }),
  wallets: (chatId: string) => request(`/api/wallets?chat_id=${encodeURIComponent(chatId)}`),
  addWallet: (chatId: string, wallet: {
    chain: string;
    label?: string;
    wallet_type: "cex" | "dex";
    address: string;
    has_api_key?: boolean;
  }) => request("/api/wallets", {
    method: "POST",
    body: JSON.stringify({ chat_id: chatId, ...wallet }),
  }),
  settings: (chatId: string) => request(`/api/settings?chat_id=${encodeURIComponent(chatId)}`),
  setSettings: (chatId: string, settings: Record<string, unknown>) =>
    request("/api/settings", {
      method: "PUT",
      body: JSON.stringify({ chat_id: chatId, ...settings }),
    }),
  watchlist: (chatId: string) =>
    request(`/api/watchlist?chat_id=${encodeURIComponent(chatId)}`),
  addWatchlist: (chatId: string, item: {
    symbol: string;
    name?: string;
    chain?: string;
    source?: string;
    address?: string;
  }) => request("/api/watchlist", {
    method: "POST",
    body: JSON.stringify({ chat_id: chatId, ...item }),
  }),
  removeWatchlist: (chatId: string, symbol: string, chain?: string) =>
    request(`/api/watchlist?chat_id=${encodeURIComponent(chat_id)}&symbol=${encodeURIComponent(symbol)}&chain=${encodeURIComponent(chain ?? "")}`, {
      method: "DELETE",
    }),
  health: () => request("/api/health"),
};
