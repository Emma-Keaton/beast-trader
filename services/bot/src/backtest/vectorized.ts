/**
 * Vectorized JS backtester — runs on-demand inside Telegram via /backtest.
 *
 * Operates on the last 500-1000 candles, completes in <300ms.
 * No timeout risk for serverless webhooks.
 */

import { EMA, RSI, SMA } from "technicalindicators";

export interface BacktestCandle {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface BacktestResult {
  symbol: string;
  timeframe: string;
  totalTrades: number;
  winRate: number;
  totalReturnPct: number;
  maxDrawdownPct: number;
  sharpe: number;
  trades: Array<{
    entryTime: number;
    exitTime: number;
    side: "LONG" | "SHORT";
    entryPrice: number;
    exitPrice: number;
    pnlPct: number;
  }>;
}

/**
 * Simple momentum + RSI backtest.
 * Entry: RSI < 30 (oversold) → LONG; RSI > 70 (overbought) → SHORT.
 * Exit: opposite signal or stop loss.
 */
export function runBacktest(candles: BacktestCandle[], opts: {
  symbol: string;
  timeframe: string;
  rsiPeriod?: number;
  stopLossPct?: number;
  takeProfitPct?: number;
}): BacktestResult {
  const symbol = opts.symbol;
  const timeframe = opts.timeframe;
  const rsiPeriod = opts.rsiPeriod ?? 14;
  const stopLossPct = opts.stopLossPct ?? 5;
  const takeProfitPct = opts.takeProfitPct ?? 10;

  const closes = candles.map((c) => c.close);
  const highs = candles.map((c) => c.high);
  const lows = candles.map((c) => c.low);

  const rsiValues = RSI.calculate({ period: rsiPeriod, values: closes });
  const rsiMap = new Map<number, number>();
  const offset = candles.length - rsiValues.length;
  rsiValues.forEach((v, i) => rsiMap.set(offset + i, v));

  const trades: BacktestResult["trades"] = [];
  let position: { side: "LONG" | "SHORT"; entryPrice: number; entryTime: number } | null = null;

  for (let i = offset; i < candles.length; i++) {
    const candle = candles[i];
    const rsi = rsiMap.get(i);
    if (rsi === undefined) continue;

    // Exit logic
    if (position) {
      const pnlPct =
        position.side === "LONG"
          ? ((candle.close - position.entryPrice) / position.entryPrice) * 100
          : ((position.entryPrice - candle.close) / position.entryPrice) * 100;

      const hitStop = pnlPct <= -stopLossPct;
      const hitTarget = pnlPct >= takeProfitPct;
      const reverseSignal =
        (position.side === "LONG" && rsi > 70) ||
        (position.side === "SHORT" && rsi < 30);

      if (hitStop || hitTarget || reverseSignal) {
        trades.push({
          entryTime: position.entryTime,
          exitTime: candle.timestamp,
          side: position.side,
          entryPrice: position.entryPrice,
          exitPrice: candle.close,
          pnlPct,
        });
        position = null;
      }
    }

    // Entry logic
    if (!position) {
      if (rsi < 30) {
        position = { side: "LONG", entryPrice: candle.close, entryTime: candle.timestamp };
      } else if (rsi > 70) {
        position = { side: "SHORT", entryPrice: candle.close, entryTime: candle.timestamp };
      }
    }
  }

  // Close any open position at last price
  if (position) {
    const last = candles[candles.length - 1];
    const pnlPct =
      position.side === "LONG"
        ? ((last.close - position.entryPrice) / position.entryPrice) * 100
        : ((position.entryPrice - last.close) / position.entryPrice) * 100;
    trades.push({
      entryTime: position.entryTime,
      exitTime: last.timestamp,
      side: position.side,
      entryPrice: position.entryPrice,
      exitPrice: last.close,
      pnlPct,
    });
  }

  const totalTrades = trades.length;
  const winningTrades = trades.filter((t) => t.pnlPct > 0).length;
  const winRate = totalTrades ? (winningTrades / totalTrades) * 100 : 0;
  const totalReturnPct = trades.reduce((sum, t) => sum + t.pnlPct, 0);

  // Max drawdown
  let cumulative = 0;
  let peak = 0;
  let maxDrawdown = 0;
  for (const t of trades) {
    cumulative += t.pnlPct;
    if (cumulative > peak) peak = cumulative;
    const dd = peak - cumulative;
    if (dd > maxDrawdown) maxDrawdown = dd;
  }

  // Sharpe (simplified)
  const returns = trades.map((t) => t.pnlPct / 100);
  const meanRet = returns.length ? returns.reduce((a, b) => a + b, 0) / returns.length : 0;
  const variance = returns.length
    ? returns.reduce((a, b) => a + Math.pow(b - meanRet, 2), 0) / returns.length
    : 0;
  const stdDev = Math.sqrt(variance);
  const sharpe = stdDev > 0 ? (meanRet / stdDev) * Math.sqrt(252) : 0;

  return {
    symbol,
    timeframe,
    totalTrades,
    winRate: Number(winRate.toFixed(2)),
    totalReturnPct: Number(totalReturnPct.toFixed(2)),
    maxDrawdownPct: Number(maxDrawdown.toFixed(2)),
    sharpe: Number(sharpe.toFixed(2)),
    trades,
  };
}
