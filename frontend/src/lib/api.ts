import { getOrCreateDeviceId } from "./device";

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) || "";
const TOKEN_KEY = "beast_jwt";

/**
 * Signed launch data, present only when opened as a Telegram Mini App. Telegram
 * puts it in the URL fragment, so it is read before the router can drop it. The
 * server verifies the signature; nothing here is trusted as identity.
 */
const freshLaunch = new URLSearchParams(window.location.hash.slice(1)).get("tgWebAppData");
const savedLaunch = sessionStorage.getItem("beast_tg_launch");
const telegramLaunch = freshLaunch || savedLaunch;
if (freshLaunch && freshLaunch !== savedLaunch) {
  sessionStorage.setItem("beast_tg_launch", freshLaunch);
  // Another Telegram account may have used this tab. Its session must not carry over.
  sessionStorage.removeItem(TOKEN_KEY);
}
export const inTelegram = Boolean(telegramLaunch);

/** Telegram sessions live per tab, so they never mix with a browser identity. */
const tokenStore = telegramLaunch ? sessionStorage : localStorage;

function token(): string | null {
  return tokenStore.getItem(TOKEN_KEY);
}

let pendingSession: Promise<string | null> | null = null;
let refused = false;

/** Sign in now. "refused" means Telegram's launch data is too old or not genuine. */
export async function signIn(): Promise<"ok" | "refused" | "offline"> {
  return (await ensureSession()) ? "ok" : refused ? "refused" : "offline";
}

/** Get a 30-day session token (the backend owns the secret). Concurrent callers share one request. */
function ensureSession(): Promise<string | null> {
  const have = token();
  if (have) return Promise.resolve(have);
  pendingSession ??= openSession().finally(() => {
    pendingSession = null;
  });
  return pendingSession;
}

async function openSession(): Promise<string | null> {
  try {
    const res = await fetch(`${API_URL}/api/auth/${telegramLaunch ? "telegram" : "session"}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(telegramLaunch ? {} : { "X-Device-ID": getOrCreateDeviceId() }) },
      body: JSON.stringify(telegramLaunch ? { initData: telegramLaunch } : { deviceId: getOrCreateDeviceId() }),
    });
    refused = res.status === 401 || res.status === 403;
    if (!res.ok) return null;
    const j = await res.json();
    tokenStore.setItem(TOKEN_KEY, j.token);
    return j.token;
  } catch {
    return null;
  }
}

async function request<T>(path: string, init: RequestInit = {}, retried = false): Promise<T> {
  const session = await ensureSession();
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(session ? { Authorization: `Bearer ${session}` } : {}),
      ...(init.headers || {}),
    },
  });
  // The session expired or the server's secret changed. Sign in again, once.
  if (res.status === 401 && session && !retried) {
    if (token() === session) tokenStore.removeItem(TOKEN_KEY);
    return request<T>(path, init, true);
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(body.error || `request failed: ${res.status}`);
  }
  return res.json() as Promise<T>;
}

/** Trading levels read out of a message. Prices are null or empty when the message gave none. */
export interface StructuredSignal {
  kind: "trade" | "whale" | "news" | "none";
  symbol: string | null;
  side: "buy" | "sell" | null;
  entry: number[];
  stop_loss: number | null;
  take_profits: number[];
  clarity: number;
  /** What the big money was doing when the message arrived. */
  opinion?: { score: number; against: string | null; lines: string[] };
}

export interface AiSignal {
  id: string;
  kind: StructuredSignal["kind"];
  symbol: string | null;
  side: "buy" | "sell" | null;
  confidence: number;
  structured: StructuredSignal;
  parser: string;
  status: "new" | "executing" | "executed" | "proposed" | "blocked" | "ignored";
  status_reason: string | null;
  latency_ms: number | null;
  created_at: string;
}

export interface MoneyMovement {
  id: string;
  kind: "cex_trade" | "cex_spike" | "dex_spike" | "whale_transfer" | "open_bets" | "cex_move" | "dex_move";
  symbol: string;
  chain: string;
  home_chain?: string;
  side: string;
  amount_usd: number;
  from_address: string | null;
  to_address: string | null;
  source: string;
  detail: Record<string, unknown> | null;
  ts: string;
}

/** How following a source would have gone over the past year. */
export interface SourcePast {
  type: "channel";
  ref: string;
  name: string;
  verdict: "good" | "unproven" | "loses";
  calls: number;
  won: number | null;
  average: number | null;
  /** Whether there were enough calls to say anything. */
  enough?: boolean;
  checked_at?: string;
}
export interface SignalSource {
  source_ref: string;
  /** Null means the general rules for tips apply. */
  auto_trade: boolean | null;
  max_position_usd: number | null;
  past: SourcePast | null;
  id: string;
  source_type: "channel" | "group";
  source_name: string;
  is_active: boolean;
  settled_signals: number;
  winning_signals: number;
  last_error: string | null;
}

export interface SignalPrefs {
  auto_trade: boolean;
  min_confidence: number;
  max_position_usd: number;
  notify_signals: boolean;
  notify_whales: boolean;
  notify_trades: boolean;
  share_results: boolean;
  notify_daily: boolean;
}

// ── API surface used by pages ─────────────────────────────
/**
 * A trade the app wants to make, waiting for the user to confirm it.
 *
 * `rationale` is deliberately a nested object rather than loose fields: the UI has
 * to show the whole case for the trade together — what the model believes, how
 * much it thinks the move is worth, what it costs to act, and what is left — and a
 * flat shape invites rendering only the flattering part of it.
 */
export type Proposal = {
  mode: "paper" | "live";
  id: string;
  symbol: string;
  side: "BUY" | "SELL";
  amount: number | null;
  notional_usd: number | null;
  limit_price: number | null;
  venue: string | null;
  /** The coin's contract address, for on-chain trades. A ticker alone is ambiguous. */
  token_mint: string | null;
  chain: string | null;
  status: "pending_signature" | "confirming" | "executed" | "declined" | "failed" | "expired";
  created_at: string;
  expires_at: string;
  decided_at: string | null;
  note: string | null;
  rationale: {
    model: string | null;
    prob_up: number | null;
    confidence: number | null;
    expected_move: number | null;
    round_trip_cost_bps: number | null;
    edge_after_cost: number | null;
  };
};

export type ProposalInbox = { proposals: Proposal[]; mode: string; asks: boolean };

/** One risk profile, as resolved by the server. */
export type RiskProfile = {
  position: number;
  sector: "conservative" | "balanced" | "aggressive";
  sectorLabel: string;
  withinSector: number;
  notionalScale: number;
  minConfidence: number;
  maxOrderUsd: number;
  maxDailyLossUsd: number;
  maxOpenPositions: number;
  minTrackDays: number;
  requiresProfitEvidence: boolean;
};

export type RiskResult = { profile: RiskProfile; settings: DeviceSettings; description: string; chosen?: boolean };
/** How much authority the app has to move money without asking. */


/** What the app may do, resolved by the server. */
export type Capabilities = {
  admin?: boolean;
  trading_mode: "paper" | "live";
  trade_authority: "auto" | "approve";
  isPaper: boolean;
  isAutonomous: boolean;
  isAssisted: boolean;
  description: string;
  options: { trading_modes: string[]; authorities: string[] };
};
/** Which introductions this user has finished. */
export type Progress = { welcome: boolean; tour: boolean; setup: boolean };

export type Results = { trades: number; win_rate: number | null; average: number | null; total: number; days?: number };

/** One of the AI's strategies and how it is doing. `average` and `total` are fractions: 0.02 is 2%. */
export interface Strategy {
  /** Switched off for everybody by the admin. */
  paused?: boolean;
  id: string;
  name: string;
  plain: string;
  level: "preparing" | "weak" | "learning" | "promising" | "proven";
  /** What it still has to show before it may use real money. */
  missing: string[];
  practice?: Results;
  /** Results on past prices it was not trained on. */
  held_out?: Results;
  /** Simply holding Bitcoin instead: over the same hours as its trades, and since the first one (a tenth of the balance per trade). */
  bitcoin?: { since: string; average: number; strategy: number; bitcoin: number } | null;
  bitcoin_held_out?: number | null;
  /** What the AI changed since the first version, oldest first. */
  changes?: string[];
  needed_trades?: number;
  practice_only?: boolean;
  /** Written by the AI itself during weekly training. */
  by_ai?: boolean;
  arbitrage?: boolean;
  /** It has no model yet, so it only watches. */
  collecting?: boolean;
  open: number;
  /** A newer version is being tried beside this one. */
  trial?: boolean;
  on: boolean;
}

/** `open` for the whole app, `on` for this person, `live` when they trade real money without being asked. */
export interface ArbitrageChoice { open: boolean; on: boolean; live: boolean; stopped: { at: string; reason: string } | null }

/** What the AI looked at last. `score` is its chance of a win, and it buys from `needs` up. */
export interface Watched { at: string; coins: number; chains?: number; closest: { symbol: string; chain: string; score: number; needs: number }[] }
export interface Watching { listed: Watched | null; onchain: Watched | null }

export interface LabTrade {
  id: string;
  strategy: string;
  symbol: string;
  chain: string;
  venue?: "cex" | "dex" | "arb";
  entry_price: number;
  stop_loss: number | null;
  take_profit: number | null;
  status: "open" | "settled";
  return_pct: number | null;
  exit_reason: string | null;
  opened_at: string;
}

export interface StrategyReport {
  strategies: Strategy[];
  /** What the last look for arbitrage found. Null when it is not running. */
  arbitrage?: {
    at: string;
    gaps: { coins: number; exchanges: string[]; best: { symbol: string; buy: string; sell: string; net: number }[] };
    fees: { open: number; best: { symbol: string; yearly: number }[] };
  } | null;
  /** `open`: the owner allows it. `live`: this user trades real money without being asked. */
  real_arbitrage?: ArbitrageChoice;
  /** The last time it tried to improve the ones in use. */
  improving?: { at: string; tried: number; started: string[] } | null;
  /** The last time the AI wrote strategies. */
  writing?: { at: string; tried: number; checked: number; added: string[] } | null;
  trades: LabTrade[];
  last_learned: string | null;
  /** What happened to the trades and tips the AI turned down. */
  /** The model taught by everybody's trades. `has_vote` once its refusals were shown to help. */
  referee?: { at: string | null; users_trades: number; has_vote: boolean; record: { learned_from: Record<string, number>; tested: number; certainty: number; kept: { trades: number; average: number | null }; refused: { trades: number; average: number | null } } | null };
  blocked?: Record<"evidence" | "model" | "tips", { trades: number; average: number | null }>;
  /** What practice has taught the AI about each market source. Above 1 counts for more. */
  sources?: { weights: Record<string, number>; cases: Record<string, number>; ignore: Record<string, boolean> };
  autopilot: boolean;
  only_my_coins: boolean;
  /** This user's own practice trades, chosen by the AI. */
  practice: Results & { proven: boolean; missing: string[]; profit_usd: number; days: number; open: number; needed: { minTrades: number; minDays: number } };
}

/** What identifies a coin. The contract address is what makes an on-chain one unambiguous. */
const coinOf = ({ symbol, name, address, chain, source, dex, pair_address }: Partial<Token> & { symbol: string }) => ({ symbol, name, address, chain, source, dex, pair_address });

export type Period = "24h" | "7d";
/** The biggest risers the AI is able to trade. */
export interface Performers {
  window: Period;
  exchange: Token[];
  onchain: Token[];
}

/** The person's own AI model. The key itself is never part of this. */
export interface AiModelView {
  providers: { id: string; name: string; keys: string | null; free: string | null }[];
  connected: {
    provider: string;
    name: string;
    url: string | null;
    model: string | null;
    problem: { code: string; at: string; text: string; retries: boolean } | null;
    checked_at: string | null;
    ideas: { at: string; count: number; total: number } | null;
    models: { id: string; free: boolean; state: "works" | "failed" | "untested" }[];
  } | null;
}
/** `stop`: the problem is the key or the provider, so testing other models is pointless now. */
export type AiModelTest = { ok: true } | { ok: false; code: string; text: string; stop: boolean };

/** Coins up to two weeks old. `unsafe` were left out because they failed the safety check. */
export interface NewCoins {
  at: string | null;
  unsafe: number;
  coins: Token[];
}

export const api = {
  marketSources: () => request<{ id: string; name: string; ok: boolean; last: string | null }[]>("/api/market-sources"),
  progress: () => request<Progress>("/api/progress"),
  saveProgress: (p: Partial<Progress>) => request<Progress>("/api/progress", { method: "PUT", body: JSON.stringify(p) }),
  aiModel: () => request<AiModelView>("/api/ai-model"),
  connectAiModel: (c: { provider: string; key: string; url?: string }) => request<AiModelView>("/api/ai-model", { method: "POST", body: JSON.stringify(c) }),
  testAiModel: (model: string) => request<AiModelTest>("/api/ai-model/test", { method: "POST", body: JSON.stringify({ model }) }),
  chooseAiModel: (model: string) => request<AiModelView>("/api/ai-model", { method: "PUT", body: JSON.stringify({ model }) }),
  disconnectAiModel: () => request<AiModelView>("/api/ai-model", { method: "DELETE" }),
  strategies: () => request<StrategyReport>("/api/strategies"),
  setStrategy: (id: string, on: boolean) => request<{ id: string; on: boolean }>(`/api/strategies/${id}`, { method: "PUT", body: JSON.stringify({ on }) }),
  closeTrade: (id: string) => request<Order>(`/api/trades/${encodeURIComponent(id)}/close`, { method: "POST" }),
  disconnectExchange: (id: string) => request<{ settings: DeviceSettings; open_positions: number }>(`/api/exchanges/${encodeURIComponent(id)}`, { method: "DELETE" }),
  trending: () => request<Token[]>("/api/markets/trending"),
  performers: (window: Period) => request<Performers>(`/api/markets/performers?window=${window}`),
  watching: () => request<Watching>("/api/markets/watching"),
  newCoins: () => request<NewCoins>("/api/markets/new"),
  chains: () => request<ChainVolume[]>("/api/markets/chains"),
  fx: () => request<FxRates>("/api/fx"),
  search: (q: string) => request<Token[]>(`/api/markets/search?q=${encodeURIComponent(q)}`),
  watchlist: () => request<WatchlistItem[]>("/api/watchlist"),
  star: (t: Partial<Token> & { symbol: string }) =>
    request("/api/watchlist", { method: "POST", body: JSON.stringify(coinOf(t)) }),
  /** Let the AI trade a coin, or stop it. Follows the coin too. */
  pick: (t: Partial<Token> & { symbol: string }, trade: boolean) =>
    request<WatchlistItem>("/api/watchlist", { method: "POST", body: JSON.stringify({ ...coinOf(t), trade }) }),
  unstar: (symbol: string, chain?: string) =>
    request(`/api/watchlist/${encodeURIComponent(symbol)}${chain ? `?chain=${encodeURIComponent(chain)}` : ""}`, { method: "DELETE" }),
  refresh: () => request("/api/watchlist/refresh", { method: "POST" }),
  research: (symbol: string, chain?: string) =>
    request<ResearchNote>("/api/research", { method: "POST", body: JSON.stringify({ symbol, chain }) }),
  signals: () => request<SignalLog[]>("/api/signals"),
  trades: () => request<Order[]>("/api/trades"),
  /** `mode` is the money the screen showed. The server refuses if it has changed since. */
  execute: (t: { symbol: string; signal: "LONG" | "SHORT"; mode: "paper" | "live"; chain?: string; address?: string | null; amount_usd?: number }) =>
    request<Order>("/api/trades/execute", { method: "POST", body: JSON.stringify(t) }),
  portfolio: () => request<Portfolio>("/api/portfolio"),
  funds: (fresh = false) => request<Funds>(`/api/funds${fresh ? "?fresh=1" : ""}`),
  arbitrageSetup: () => request<ArbitrageSetup>("/api/arbitrage/setup"),
  arbitragePlan: (total: number) => request<ArbitragePlan>(`/api/arbitrage/plan?total=${total}`),
  startArbitrage: (total_usd: number, agreed: ArbitragePlan) => request<{ started?: boolean; waiting?: boolean }>("/api/arbitrage/start", { method: "POST", body: JSON.stringify({ total_usd, agreed }) }),
  stopArbitrage: (sell: boolean) => request<{ stopped: boolean; sold?: boolean; pnl_usd?: number; error?: string }>("/api/arbitrage/stop", { method: "POST", body: JSON.stringify({ sell }) }),
  sellEverything: () => request<{ sold: { symbol: string; pnl_usd: number | null }[]; left: { symbol: string; why: string }[] }>("/api/sell-everything", { method: "POST", body: JSON.stringify({ confirm: true }) }),
  /** Buy again after the pause that follows a big loss. */
  goOn: () => request<{ ok: boolean }>("/api/go-on", { method: "POST", body: JSON.stringify({ confirm: true }) }),
  makeExchangeKey: (id: string) => request<{ public_key: string }>(`/api/exchanges/${encodeURIComponent(id)}/new-key`, { method: "POST" }),
  setPractice: (start_usd: number) => request<Portfolio>("/api/practice", { method: "PUT", body: JSON.stringify({ start_usd }) }),
  settings: () => request<DeviceSettings>("/api/settings"),
  saveSettings: (s: Partial<Omit<DeviceSettings, "exchanges">> & { exchanges?: Record<string, { apiKey?: string; apiSecret?: string; passphrase?: string; made?: boolean }> }) =>
    request<DeviceSettings>("/api/settings", { method: "PUT", body: JSON.stringify(s) }),
  /**
   * Switch paper <-> live.
   *
   * A dedicated route rather than a field on `saveSettings`, because going live
   * is the one irreversible decision in the app and it must not ride along with
   * an ordinary autosaving preferences save. `confirm` is required by the server
   * for `live`; the refusal to send it silently is deliberate friction.
   *
   * Goes to paper without confirmation — a user must never be locked out of
   * reducing their own risk.
   */
  setTradingMode: (mode: "paper" | "live", confirm = false) =>
    request<{ ok: boolean; mode: string; note?: string }>(`/api/trading-mode`, {
      method: "POST",
      body: JSON.stringify({ mode, confirm }),
    }),
  liveReadiness: () =>
    request<{
      ready: boolean;
      checks: { name: string; passed: boolean; detail: string }[];
      failures: { name: string; passed: boolean; detail: string }[];
      note: string;
      /** Real money is open for the whole app. */
      open: boolean;
      real_arbitrage: ArbitrageChoice;
    }>("/api/live/readiness"),
  /**
   * The risk slider. One control, three sectors.
   *
   * The server resolves the position and returns every resulting limit, so the
   * numbers shown next to the slider are the numbers actually enforced. The UI
   * never reimplements the mapping — a client-side copy would drift from the gate
   * and quietly tell the user something different from what is enforced.
   */
  /**
   * What the app is currently allowed to do, resolved server-side.
   *
   * The UI renders this description verbatim rather than deriving one from the
   * settings itself — a client-side reimplementation is exactly how a screen
   * ends up claiming "unattended" for a combination the server refuses.
   */
  capabilities: () =>
    request<Capabilities>("/api/capabilities"),
  currentRisk: () => request<RiskResult>("/api/risk"),
  risk: (position: number) =>
    request<RiskResult>("/api/risk", { method: "PUT", body: JSON.stringify({ position }) }),

  /**
   * Venues available to connect.
   *
   * Fetched rather than hardcoded. The list used to be four literal fields for two
   * exchanges in the Settings page, which silently capped the app at those two
   * while the backend supported six — and the mismatch was invisible until you
   * tried to connect a third.
   */
  exchanges: () =>
    request<{
      exchanges: { id: string; label: string; note?: string; needsPassphrase?: boolean; makesKey?: boolean; arbitrage?: boolean }[];
      default: string;
    }>("/api/exchanges"),

  /** Trades waiting for a yes or no. Live ones unless `all` is set. */
  proposals: (all = false) => request<ProposalInbox>(`/api/proposals${all ? "?all=true" : ""}`),
  declineProposal: (id: string) =>
    request<{ ok: boolean }>(`/api/proposals/${encodeURIComponent(id)}/decline`, { method: "POST" }),
  confirmProposal: (id: string) =>
    request<{ order: Order }>(`/api/proposals/${encodeURIComponent(id)}/confirm`, { method: "POST" }),
  wallet: () => request<WalletView>("/api/wallet"),
  walletBalances: (addresses: { solana?: string; evm?: string } = {}) =>
    request<ChainBalance[]>("/api/wallet/balances", { method: "POST", body: JSON.stringify(addresses) }),
  /** Checks a Solana address can receive a withdrawal, and gives the timestamp the transfer needs. */
  solanaTransfer: (to: string) =>
    request<{ blockhash: string; lastValidBlockHeight: number }>("/api/wallet/solana-transfer", { method: "POST", body: JSON.stringify({ to }) }),
  connectWallet: (accessToken: string) =>
    request<{ wallet: TradingWallet }>("/api/wallet/connect", { method: "POST", body: JSON.stringify({ accessToken }) }),
  /** The rules this person is about to agree to, made for their own two wallets. */
  walletRules: (accessToken: string) =>
    request<{ policies: { solana: string; ethereum: string } }>("/api/wallet/rules", { method: "POST", body: JSON.stringify({ accessToken }) }),
  /** A pass for the page that opens inside Phantom or MetaMask. A cap of 0 takes the allowance back. */
  startLink: (chain: string, cap_usd: number) => request<{ token: string; minutes: number }>("/api/wallet/link", { method: "POST", body: JSON.stringify({ chain, cap_usd }) }),
  unlinkWallet: (chain: string) => request<{ ok: boolean }>(`/api/wallet/link/${encodeURIComponent(chain)}`, { method: "DELETE" }),
  /** The server asks the wallet service whether there is a backup email. */
  walletBackup: (accessToken: string) => request<{ wallet: TradingWallet }>("/api/wallet/backup", { method: "POST", body: JSON.stringify({ accessToken }) }),
  keysSaved: () => request<{ wallet: TradingWallet }>("/api/wallet/keys-saved", { method: "POST" }),
  saveFunding: (f: Funding | { from: null }) => request<{ funding: Funding | null }>("/api/wallet/funding", { method: "PUT", body: JSON.stringify(f) }),
  disconnectWallet: () => request<{ wallet: TradingWallet; open_positions: number }>("/api/wallet/disconnect", { method: "POST" }),
  walletLimit: (daily_limit_usd: number) =>
    request<{ wallet: TradingWallet }>("/api/wallet/limit", { method: "PUT", body: JSON.stringify({ daily_limit_usd }) }),
  sellPosition: (id: string) => request<Order>(`/api/wallet/positions/${encodeURIComponent(id)}/sell`, { method: "POST" }),
  aiSignals: () => request<AiSignal[]>("/api/ai-signals"),
  readSignal: (text: string) => request<AiSignal>("/api/ai-signals", { method: "POST", body: JSON.stringify({ text }) }),
  executeAiSignal: (id: string) =>
    request<{ order?: Order; proposal?: Proposal }>(`/api/ai-signals/${encodeURIComponent(id)}/execute`, { method: "POST" }),
  movements: (kind = "") => request<MoneyMovement[]>(`/api/money-movements${kind ? `?kind=${kind}` : ""}`),
  signalSources: () => request<SignalSource[]>("/api/signal-sources"),
  addSignalSource: (value: string) =>
    request<SignalSource>("/api/signal-sources", { method: "POST", body: JSON.stringify({ type: "channel", value }) }),
  sourceCatalogue: () => request<SourcePast[]>("/api/source-catalogue"),
  editSignalSource: (id: string, patch: { is_active?: boolean; source_name?: string; value?: string; auto_trade?: boolean | null; max_position_usd?: number | null }) =>
    request<SignalSource>(`/api/signal-sources/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(patch) }),
  removeSignalSource: (id: string) => request<{ ok: boolean }>(`/api/signal-sources/${encodeURIComponent(id)}`, { method: "DELETE" }),
  signalPrefs: () => request<SignalPrefs>("/api/user-preferences"),
  saveSignalPrefs: (p: Partial<SignalPrefs>) => request<SignalPrefs>("/api/user-preferences", { method: "PUT", body: JSON.stringify(p) }),
  /** Whether the exchange accepts the saved key, and whether that key could move money out. */
  checkExchange: (id: string) => request<{ ok: boolean; reason: string | null; can_withdraw: boolean | null; can_trade: boolean | null }>(`/api/exchanges/${encodeURIComponent(id)}/check`, { method: "POST" }),

  // The server answers these for the admin only.
  adminOverview: () => request<AdminOverview>("/api/admin/overview"),
  adminUsers: () => request<AdminUser[]>("/api/admin/users"),
  adminTrades: () => request<(Order & { device_id: string })[]>("/api/admin/trades"),
  adminDecisions: () => request<AdminDecision[]>("/api/admin/decisions"),
  adminLog: () => request<{ id: string; action: string; target: string | null; created_at: string }[]>("/api/admin/log"),
  adminSafety: (body: AdminAction) => request("/api/admin/safety", { method: "POST", body: JSON.stringify(body) }),
  adminRealMoney: (name: RealMoneySwitch, on: boolean) => request(`/api/admin/real-money/${name}`, { method: "PUT", body: JSON.stringify({ on, confirm: on }) }),
  adminJob: (name: string, action: "run" | "pause" | "resume") => request(`/api/admin/jobs/${name}`, { method: "POST", body: JSON.stringify({ action }) }),
  adminUser: (id: string, action: string) => request(`/api/admin/users/${encodeURIComponent(id)}`, { method: "POST", body: JSON.stringify({ action }) }),
  adminFeeWallet: () => request<FeeWallet>("/api/admin/fee-wallet"),
  adminCreateFeeWallet: () => request<FeeWallet>("/api/admin/fee-wallet", { method: "POST" }),
  adminFeeLimit: (daily_usd: number) => request<FeeWallet>("/api/admin/fee-wallet", { method: "PUT", body: JSON.stringify({ daily_usd }) }),
  adminStrategy: (id: string, on: boolean) => request(`/api/admin/strategies/${id}`, { method: "PUT", body: JSON.stringify({ on }) }),
};

// ── shared types ───────────────────────────────────────────
export type AdminAction = { action: "stop" | "stop_all" | "resume" } | { action: "clear"; id: string };
export interface AdminJob {
  name: string;
  every_min: number;
  paused: boolean;
  /** It has missed several turns. */
  late: boolean;
  at: string | null;
  ms?: number;
  ok?: boolean;
  error?: string | null;
  fails?: number;
  result?: Record<string, unknown> | null;
}
export type RealMoneySwitch = "trading" | "arbitrage";
interface AdminTotals { open: number; open_usd: number; finished_24h: number; result_24h: number }
export interface AdminOverview {
  problems: string[];
  database: { connected: boolean; detail: string };
  network: string;
  /** `locked`: a server setting keeps it closed. */
  real_money: Record<RealMoneySwitch, { on: boolean; locked: boolean }> & { at: string | null };
  wallets_enabled: boolean;
  safety: { halted: boolean; exitsHalted: boolean; reason: string; at: string | null; stops: { id: string; state: "closed" | "warning" | "open"; reason: string }[] };
  users: { total: number; new_24h: number; live: number; blocked: number; testers: number; max_testers: number };
  paper: AdminTotals;
  live: AdminTotals;
  jobs: AdminJob[];
  strategies: { id: string; name: string; level: string; open: number; on: boolean }[];
  sources: { name: string; ok: boolean; waiting?: boolean }[];
}
export interface AdminUser {
  id: string;
  joined: string;
  mode: "paper" | "live";
  autopilot: boolean;
  blocked: string | null;
  /** May use real money. */
  tester: boolean;
  admin: boolean;
  exchanges: string[];
  wallet: boolean;
  open_paper: number;
  open_live: number;
}
export interface AdminDecision { id: string; at: string; user: string; symbol: string; action: string; reasons: string[]; usd: number | null }

export interface Token {
  id?: string;
  symbol: string;
  name?: string;
  /** Contract address — what makes a DEX token unambiguous. */
  address?: string | null;
  token_id?: string | null;
  price_usd?: number | null;
  change_24h?: number | null;
  change_1h?: number | null;
  change_7d?: number | null;
  /** When the coin's first pool opened. Only new coins carry it. */
  born_at?: string;
  /** One of the coins the AI trades without being asked. */
  by_default?: boolean;
  chain?: string | null;
  /** The blockchain of a coin known from exchanges: "Bitcoin", "Solana". */
  home_chain?: string;
  dex?: string;
  pair_address?: string;
  liquidity_usd?: number | null;
  volume_h24?: number | null;
  volume_6h?: number | null;
  buys_1h?: number | null;
  sells_1h?: number | null;
  icon?: string | null;
  url?: string;
  momentum?: number;
  source?: string;
}

export interface ChainVolume {
  chain: string;
  total24h: number | null;
  change_1d: number | null;
  dexCount: number;
}

export interface CacheStats {
  name: string;
  size: number;
  inFlight: number;
  hitRate: number | null;
}

export interface SourceHealth {
  host: string;
  state: "closed" | "open" | "half-open";
  failures: number;
}

export interface ModelInfo {
  trained: boolean;
  promoted?: boolean;
  name?: string;
  verdict?: { promoted: boolean; reasons: string[]; headline: string } | null;
  metrics?: Record<string, number> | null;
}

export interface WatchlistItem extends Token {
  token_id?: string | null;
  /** The AI may trade this coin for the user. */
  trade?: boolean;
  created_at?: string;
}

export interface Prediction {
  signal: "LONG" | "SHORT" | "HOLD";
  confidence: number;
  target_price: number | null;
  horizon: string;
  reason?: string;
  rationale?: string;
  model: string;
}

export interface ResearchNote {
  token: { symbol: string; name: string; chain: string; source: string; address?: string | null };
  market: { price_usd: number | null; change_24h: number | null; volume_h24: number | null; liquidity_usd: number | null };
  summary: string;
  prediction: Prediction;
  generated_at: string;
  engine: string;
}

export interface SignalLog {
  id: string;
  token: string;
  signal: string;
  confidence: number;
  data_json: ResearchNote;
  created_at: string;
}

/** What someone has, in US dollars: practice or real money, whichever is in use. Profits are after costs. */
export interface Portfolio {
  mode: "paper" | "live";
  /** False when real money is on but no exchange or wallet is connected. */
  connected: boolean;
  /** Practice only. */
  start_usd: number | null;
  since: string | null;
  /** Null when the exchange or wallet could not be read. */
  value_usd: number | null;
  cash_usd: number | null;
  /** The most one trade may use right now, on an exchange and on-chain. */
  max_trade_usd: { cex: number; dex: number };
  in_trades_usd: number;
  finished_usd: number;
  open_usd: number;
  result_usd: number;
  result_pct: number | null;
  finished: number;
  won: number;
  /** The part of `finished_usd` that came from arbitrage. */
  arbitrage: { trades: number; usd: number };
  open: { id: string; symbol: string; price: number; pnl_usd: number; pnl_pct: number }[];
  unpriced: number;
  /** Real money only: accounts that could not be read, so are not in the total. */
  unread?: string[];
  guard?: Guard;
  /** The practice balances to choose from. */
  limits: { min: number; max: number } | null;
}

export interface Order {
  id: string;
  symbol: string;
  side: string;
  qty: number;
  notional_usd: number;
  filled_price?: number;
  status: string;
  mode: string;
  venue?: string;
  chain?: string;
  rationale?: string;
  note?: string | null;
  stop_loss?: number | null;
  take_profit?: number | null;
  venue_order_id?: string | null;
  exit_tx?: string | null;
  pnl_usd?: number | null;
  pnl_pct?: number | null;
  exit_price?: number | null;
  /** The AI strategy that chose it. Empty for tips and hand-placed trades. */
  strategy?: string | null;
  source_id?: string | null;
  due_at?: string | null;
  settled_at?: string | null;
  created_at: string;
}

/** A network the Beast wallet can trade on. */
export interface WalletChain {
  key: string;
  label: string;
  kind: "solana" | "evm";
  /** The network's number, on Ethereum-type networks. */
  id: number | null;
  /** The coin that pays network fees. */
  native: string;
  minNative: number;
  usdc: string;
  usdcDecimals: number;
  usdt: string;
  usdtDecimals: number;
  /** Web address of a transaction, without its id. */
  tx: string;
}

export interface TradingWallet {
  connected: boolean;
  solana: string | null;
  evm: string | null;
  daily_limit_usd: number;
  /** A backup email exists, so losing Telegram does not mean losing the wallet. */
  backup: boolean;
  /** They said they saved their private keys. */
  keys_saved: boolean;
  /** Where they are in adding money. */
  funding: Funding | null;
}

export interface Funding { from: "exchange" | "wallet" | "none"; step: number; exchange: string | null; chain: string | null }

export interface WalletView extends TradingWallet {
  /** May use real money while it is open to testers only. */
  invited: boolean;
  /** What it takes to start, and more on Ethereum. */
  start_usd: number;
  start_usd_ethereum: number;
  /** Networks where Beast pays a new person's first network fee. */
  fees_paid_on: string[];
  /** Networks where the money is there but the first fee is not, and networks that are ready. */
  care: { waiting: string[]; ready: string[] };
  enabled: boolean;
  appId: string;
  signerId: string;
  /** Own wallets that Beast may draw USDC from, up to what their owner allowed. */
  linked: LinkedWallet[];
  linkCap: { min: number; max: number };
  chains: WalletChain[];
  dailyLimit: { min: number; max: number; default: number };
  /** Whether this server may place real on-chain orders at all. */
  server_live: boolean;
  mode: "paper" | "live";
  authority: "auto" | "approve";
  positions: Order[];
}

export interface LinkedWallet {
  chain: string;
  label: string;
  address: string;
  cap_usd: number;
  native_symbol: string;
  /** Null when the network could not be read. */
  usdc: number | null;
  native: number | null;
  /** What is left of the allowance, and how much of it is really there to use. */
  allowed_usd: number | null;
  usable_usd: number | null;
}

/** One account the person connected: an exchange, the Beast wallet on one chain, or a linked wallet. */
export interface FundSource {
  id: string;
  kind: "exchange" | "wallet" | "linked";
  label: string;
  address: string | null;
  chain?: string;
  /** False when it could not be read. Its amounts are then null and left out of the total. */
  ok: boolean;
  total_usd: number | null;
  free_usd: number | null;
  allowed_usd?: number | null;
  /** `value_usd` is null for a coin without a known price. */
  assets: { symbol: string; amount: number; value_usd: number | null }[];
}
export interface Funds {
  at: string;
  connected: boolean;
  total_usd: number | null;
  free_usd: number | null;
  unread: string[];
  sources: FundSource[];
}

export interface ArbitrageSetup {
  open: boolean;
  on: boolean;
  live: boolean;
  stopped: { at: string; reason: string } | null;
  enough_usd: number;
  exchanges: { id: string; label: string; connected: boolean; ok: boolean | null; usdt: number | null; coins: { symbol: string; value_usd: number }[] }[];
  steps: Record<"exchanges" | "dollars" | "automatic" | "proven", boolean>;
  invited: boolean;
  waiting: { total_usd: number; at: string } | null;
  started: { symbol: string; home: string; away: string; total_usd: number; paid_usd: number; started_at: string } | null;
  /** How much a person can start with. */
  total: { min: number; max: number; suggested: number };
  ready: boolean;
  /** Coins whose price gaps came up most, and where the coin would have to be. */
  usual: { symbol: string; sell: string; sell_name: string; buy_names: string[]; times: number }[];
  days: number;
}

/** What Start would do. `problem` says why it can't. */
export interface ArbitragePlan { problem?: string; symbol?: string; home?: string; away?: string; home_name?: string; away_name?: string; times?: number; total_usd?: number; buy_usd?: number }

/** The limits that protect real money. */
export interface Guard { approved: boolean; paused: { at: string; lost_usd: number; share: number } | null; start_usd: number; enough: boolean | null; per_trade_usd: number | null }

export interface FeeWallet {
  enabled: boolean;
  created: boolean;
  evm?: string;
  solana?: string;
  daily_usd?: number;
  daily?: { min: number; max: number };
  month_cap_usd?: number;
  today_usd?: number;
  month_usd?: number;
  chains?: { chain: string; label: string; native: number | null; symbol: string; usd: number | null; fee: number; fee_usd: number | null; fees_left: number | null }[];
  payments?: { user: string; chain: string; native: number; symbol: string; usd: number; status: string; at: string; hash: string | null }[];
}

export interface ChainBalance {
  chain: string;
  /** Null when the network could not be read. */
  usdc: number | null;
  usdt: number | null;
  native: number | null;
  ready: boolean;
}

export interface FxRates {
  available: boolean;
  /** Multiplier: display amount = usd amount * rates[currency]. */
  rates: Record<string, number>;
  updated: string | null;
  source: string;
  supported: string[];
}

export interface DeviceSettings {
  autopilot?: boolean;
  only_my_coins?: boolean;
  real_arbitrage?: boolean;
  trading_mode?: "paper" | "live";
  max_order_usd?: number;
  auto_trade_min_confidence?: number;
  /** Display currency. Display only — never affects stored prices or sizing. */
  currency?: string;
  /** How much authority the app has. Defaults to paper when unset. */
  trade_authority?: "auto" | "approve";
  /** The same choice for practice money, kept apart so neither changes the other. */
  practice_authority?: "auto" | "approve";
  /** Which venue live orders go to. Others may also be connected. */
  exchange_id?: string;
  /**
   * Connected venues, masked by the API as `{hasKey, hasSecret, hasPassphrase}`.
   * Never contains a secret: the client can render "connected" but cannot read a
   * key back, even one it just typed.
   */
  exchanges?: Record<string, { hasKey?: boolean; hasSecret?: boolean; hasPassphrase?: boolean }>;
}
