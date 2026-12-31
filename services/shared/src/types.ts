/**
 * Shared types between Telegram Serverless and Vercel Worker
 */

export type Chain = "solana" | "ethereum" | "base" | "bsc" | "arbitrum" | "polygon" | "cex";

export type WalletType = "cex" | "dex";

export type TradingMode = "paper" | "live";

export type OrderSide = "buy" | "sell";

export type OrderStatus = "filled_paper" | "queued_live" | "filled_live" | "settled" | "blocked";

export interface UserSettings {
  chat_id: string;
  trading_mode: TradingMode;
  risk_level?: number;
  autopilot?: boolean;
  max_order_usd?: number;
  auto_trade_min_confidence?: number;
  wallet_address?: string;
  wallet_chain?: Chain;
  exchange_id?: string;
  trade_authority?: string;
  custody?: string;
  [key: string]: unknown;
}

export interface Wallet {
  chain: Chain;
  label: string;
  wallet_type: WalletType;
  address: string;
  has_api_key?: boolean;
}

export interface Order {
  id?: string;
  chat_id: string;
  symbol: string;
  chain: Chain;
  venue: "cex" | "dex";
  side: OrderSide;
  qty: number;
  notional_usd: number;
  limit_price?: number;
  stop_loss?: number;
  take_profit?: number;
  confidence: number;
  rationale?: string;
  mode: TradingMode;
  status: OrderStatus;
  filled_price?: number;
  filled_at?: string;
  pnl_usd?: number;
  note?: string;
  probability?: number;
  model?: string;
  features?: number[];
  exit_price?: number;
  pnl_pct?: number;
  due_at?: string;
  settled_at?: string;
  created_at?: string;
}

export interface WhaleFlow {
  wallet: string;
  symbol?: string;
  chain: Chain;
  ts: string;
  side: "buy" | "sell" | "unknown";
  amount_usd: number;
  token_amount?: number;
  tx_signature?: string;
}

export interface MoneyMovement {
  symbol: string;
  chain: Chain;
  side: "inflow" | "outflow" | "transfer" | "bridge";
  amount_usd: number;
  tx_hash: string;
  source: "helius" | "alchemy" | "cex";
  ts: string;
}

export interface TopPerformer {
  chain: Chain;
  symbol: string;
  score: number;
  volume_24h?: number;
  price_change_24h?: number;
  liquidity_usd?: number;
  whale_buy_pressure?: number;
}

export interface InferenceRequest {
  chat_id: string;
  features: number[];
}

export interface InferenceResponse {
  loaded: boolean;
  probability: number;
  signal: "LONG" | "SHORT" | "HOLD";
}

export interface BacktestRequest {
  chat_id: string;
  symbol: string;
  timeframe: string;
  candles: Array<{
    timestamp: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  }>;
}

export interface BacktestResponse {
  symbol: string;
  timeframe: string;
  total_trades: number;
  win_rate: number;
  total_return_pct: number;
  max_drawdown_pct: number;
  sharpe: number;
}

export interface CircuitBreakerStatus {
  enabled: boolean;
  reason: string | null;
  daily_loss_usd: number;
  loss_streak: number;
}

export interface VercelWebhookPayload {
  chat_id: string;
  symbol: string;
  side: "buy" | "sell";
  notional_usd: number;
  intent: TradingMode;
  exchange_id?: string;
  model_basis?: "model" | "rules";
  confidence?: number;
}

export interface VercelExecutionResponse {
  success: boolean;
  order?: Order;
  error?: string;
}

export interface DailySummary {
  chat_id: string;
  date: string;
  pnl_usd: number;
  trades: number;
  wins: number;
  win_rate: number;
  top_trade?: Order;
  bottom_trade?: Order;
  whale_activity: string;
  model_edge: number;
}

export interface ApiError {
  error: string;
}

export const VERCEL_HEALTH_KEY_HEADER = "x-vercel-health-key";

export const DEFAULT_CHAINS: Chain[] = ["solana", "ethereum", "base", "arbitrum", "bsc", "polygon"];

export const DEX_WALLETS = [
  { name: "Phantom", chain: "solana", scheme: "phantom-app://" },
  { name: "Solflare", chain: "solana", scheme: "solflare://" },
  { name: "MetaMask", chain: "ethereum", scheme: "metamask://" },
  { name: "Trust Wallet", chain: "multi", scheme: "trust://" },
] as const;

export const CEX_VENUES = [
  { id: "binance", label: "Binance", note: "Spot trading, API key + secret" },
  { id: "coinbase", label: "Coinbase", note: "Spot trading, API key + secret" },
  { id: "bybit", label: "Bybit", note: "Spot trading, API key + secret" },
  { id: "okx", label: "OKX", note: "Spot trading, API key + secret + passphrase" },
] as const;

export const MIN_WHALE_USD = 50000;