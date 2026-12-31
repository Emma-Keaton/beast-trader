/**
 * Circuit breaker — global kill switch for trading.
 *
 * Can be tripped by drawdown, loss streak, stale data, or manual override.
 * Once tripped, all order paths are refused until reset.
 *
 * Supports both global (all users) and per-chat kill switches.
 */

export interface CircuitBreakerState {
  enabled: boolean;
  reason: string | null;
  trippedAt: number | null;
  dailyLossUsd: number;
  lossStreak: number;
  lastTrippedBy: string | null;
}

export class CircuitBreaker {
  private state: CircuitBreakerState = {
    enabled: false,
    reason: null,
    trippedAt: null,
    dailyLossUsd: 0,
    lossStreak: 0,
    lastTrippedBy: null,
  };

  /** Per-chat kill switches: chatId -> state. */
  private perChat = new Map<string, CircuitBreakerState>();

  /** Max daily loss before tripping (USD). */
  private maxDailyLossUsd: number;
  /** Max consecutive losses before tripping. */
  private maxLossStreak: number;

  constructor(opts: { maxDailyLossUsd?: number; maxLossStreak?: number } = {}) {
    this.maxDailyLossUsd = opts.maxDailyLossUsd ?? 50;
    this.maxLossStreak = opts.maxLossStreak ?? 5;
  }

  /** Global: can trade at all. */
  canTrade(): boolean {
    return !this.state.enabled;
  }

  /** Per-chat: can this chat trade (respects global kill switch). */
  canTradeForChat(chatId: string): boolean {
    if (!this.canTrade()) return false;
    const pc = this.perChat.get(chatId);
    return !pc?.enabled;
  }

  get reason(): string {
    return this.state.reason ?? "trading is allowed";
  }

  get status(): CircuitBreakerState {
    return { ...this.state };
  }

  /** Get per-chat breaker state. */
  getChatStatus(chatId: string): CircuitBreakerState | null {
    return this.perChat.get(chatId) ?? null;
  }

  /** Global: trip the breaker — halts all trading for all users. */
  trip(reason: string, triggeredBy: string) {
    this.state.enabled = true;
    this.state.reason = reason;
    this.state.trippedAt = Date.now();
    this.state.lastTrippedBy = triggeredBy;
    console.warn(`[circuit-breaker] GLOBAL TRIPPED: ${reason} (by ${triggeredBy})`);
  }

  /** Global: reset — re-enables trading globally. */
  reset() {
    this.state.enabled = false;
    this.state.reason = null;
    this.state.trippedAt = null;
    this.state.lastTrippedBy = null;
    console.log("[circuit-breaker] GLOBAL RESET — trading re-enabled");
  }

  /** Per-chat: trip for a specific chat only. */
  tripChat(chatId: string, reason: string, triggeredBy: string) {
    this.perChat.set(chatId, {
      enabled: true,
      reason,
      trippedAt: Date.now(),
      dailyLossUsd: 0,
      lossStreak: 0,
      lastTrippedBy: triggeredBy,
    });
    console.warn(`[circuit-breaker] CHAT TRIPPED ${chatId}: ${reason} (by ${triggeredBy})`);
  }

  /** Per-chat: reset for a specific chat. */
  resetChat(chatId: string) {
    this.perChat.delete(chatId);
    console.log(`[circuit-breaker] CHAT RESET ${chatId}`);
  }

  /** Record a realised loss; trips if daily cap or streak exceeded. */
  recordLoss(pnlUsd: number) {
    this.state.dailyLossUsd += Math.abs(pnlUsd);
    if (pnlUsd < 0) this.state.lossStreak += 1;
    else this.state.lossStreak = 0;

    if (
      !this.state.enabled &&
      (this.state.dailyLossUsd >= this.maxDailyLossUsd ||
        this.state.lossStreak >= this.maxLossStreak)
    ) {
      this.trip(
        `daily loss $${this.state.dailyLossUsd.toFixed(2)} or streak ${this.state.lossStreak}`,
        "risk-manager",
      );
    }
  }

  /** Record a realised P&L (positive or negative). */
  recordPnl(pnlUsd: number) {
    if (pnlUsd < 0) this.recordLoss(pnlUsd);
  }

  setMaxDailyLoss(usd: number) {
    this.maxDailyLossUsd = usd;
  }

  setMaxLossStreak(n: number) {
    this.maxLossStreak = n;
  }
}

/** Singleton breaker instance shared across all execution paths. */
export const breaker = new CircuitBreaker({
  maxDailyLossUsd: Number(process.env.MAX_DAILY_LOSS_USD ?? 50),
  maxLossStreak: Number(process.env.MAX_LOSS_STREAK ?? 5),
});
