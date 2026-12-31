/**
 * Circuit breaker — global kill switch for trading.
 *
 * Can be tripped by drawdown, loss streak, stale data, or manual override.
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

  private perChat = new Map<string, CircuitBreakerState>();

  private maxDailyLossUsd: number;
  private maxLossStreak: number;

  constructor(opts: { maxDailyLossUsd?: number; maxLossStreak?: number } = {}) {
    this.maxDailyLossUsd = opts.maxDailyLossUsd ?? 50;
    this.maxLossStreak = opts.maxLossStreak ?? 5;
  }

  canTrade(): boolean {
    return !this.state.enabled;
  }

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

  getChatStatus(chatId: string): CircuitBreakerState | null {
    return this.perChat.get(chatId) ?? null;
  }

  trip(reason: string, triggeredBy: string) {
    this.state.enabled = true;
    this.state.reason = reason;
    this.state.trippedAt = Date.now();
    this.state.lastTrippedBy = triggeredBy;
    console.warn(`[circuit-breaker] GLOBAL TRIPPED: ${reason} (by ${triggeredBy})`);
  }

  reset() {
    this.state.enabled = false;
    this.state.reason = null;
    this.state.trippedAt = null;
    this.state.lastTrippedBy = null;
    console.log("[circuit-breaker] GLOBAL RESET — trading re-enabled");
  }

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

  resetChat(chatId: string) {
    this.perChat.delete(chatId);
    console.log(`[circuit-breaker] CHAT RESET ${chatId}`);
  }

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

export const breaker = new CircuitBreaker({
  maxDailyLossUsd: Number(process.env.MAX_DAILY_LOSS_USD ?? 50),
  maxLossStreak: Number(process.env.MAX_LOSS_STREAK ?? 5),
});