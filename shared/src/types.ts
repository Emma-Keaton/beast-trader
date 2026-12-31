// Beast-Trader Shared Types
// Used across backend, frontend, worker, and telegram-bot

export type Chain = 'solana' | 'ethereum' | 'base' | 'arbitrum' | 'bsc' | 'polygon' | 'bitcoin';

export type TradeSide = 'buy' | 'sell' | 'hold';

export type OrderStatus = 'pending' | 'filled' | 'failed' | 'cancelled';

export type TradeIntent = 'paper' | 'live';

export type SourceType = 'channel' | 'group' | 'user' | 'twitter' | 'website';

export type SignalType = 'buy' | 'sell' | 'hold' | 'whale' | 'news' | 'unknown';

export type MovementType = 'whale_buy' | 'whale_sell' | 'exchange_inflow' | 'exchange_outflow' | 'dex_swap';

export type SignalSource = 'ai_model' | 'telegram_signal' | 'whale_movement' | 'technical';

export interface User {
  id: string;
  chat_id?: string;
  email?: string;
  username?: string;
  first_name?: string;
  last_name?: string;
  trading_mode: TradeIntent;
  min_confidence: number;
  auto_trade: boolean;
  notify_on_signals: boolean;
  notify_on_whales: boolean;
  max_position_size_usd: number;
  preferred_chains: Chain[];
  created_at: string;
  updated_at: string;
}

export interface Wallet {
  id: string;
  chat_id: string;
  chain: Chain;
  label: string;
  wallet_type: 'cex' | 'dex';
  address: string;
  has_api_key: boolean;
  created_at: string;
}

export interface SignalSource {
  id: string;
  chat_id: string;
  source_type: SourceType;
  source_id: string;
  source_name: string;
  source_url?: string;
  is_active: boolean;
  added_at: string;
}

export interface RawSignal {
  id: string;
  source_id: string;
  source_type: SourceType;
  raw_text: string;
  signal_type?: SignalType;
  confidence_score?: number;
  processed: boolean;
  received_at: string;
  processed_at?: string;
}

export interface MoneyMovement {
  id: string;
  chain: Chain;
  token_symbol: string;
  token_address?: string;
  amount_usd: number;
  amount_tokens?: number;
  from_wallet?: string;
  to_wallet?: string;
  tx_hash?: string;
  movement_type: MovementType;
  detected_at: string;
  processed: boolean;
}

export interface AISignal {
  id: string;
  chat_id: string;
  symbol: string;
  side: TradeSide;
  confidence: number;
  source_type: SignalSource;
  source_id?: string;
  entry_price?: number;
  stop_loss?: number;
  take_profit?: number;
  risk_score: number;
  expected_hold_time: 'scalp' | 'day' | 'swing';
  executed: boolean;
  execution_tx_hash?: string;
  created_at: string;
  executed_at?: string;
}

export interface TradeExecution {
  id: string;
  signal_id?: string;
  chat_id: string;
  symbol: string;
  side: TradeSide;
  amount_usd: number;
  entry_price?: number;
  venue: 'cex' | 'dex' | 'paper';
  venue_order_id?: string;
  status: OrderStatus;
  pnl_pct?: number;
  pnl_usd?: number;
  executed_at: string;
  closed_at?: string;
}

export interface TrainingData {
  id: string;
  signal_id?: string;
  features: Record<string, any>;
  actual_outcome?: number;
  was_profitable?: boolean;
  created_at: string;
}

export interface UserPreference {
  chat_id: string;
  min_confidence: number;
  auto_trade: boolean;
  notify_on_signals: boolean;
  notify_on_whales: boolean;
  max_position_size_usd: number;
  preferred_chains: Chain[];
  updated_at: string;
}

export interface CircuitBreaker {
  id: string;
  chat_id: string;
  enabled: boolean;
  reason?: string;
  daily_loss_usd: number;
  loss_streak: number;
  updated_at: string;
}

export interface APIResponse<T = any> {
  success: boolean;
  data?: T;
  error?: string;
  timestamp: string;
}

export interface PaginationParams {
  page?: number;
  limit?: number;
}

export interface PaginatedResponse<T> extends APIResponse<T[]> {
  total: number;
  page: number;
  limit: number;
  total_pages: number;
}