import { EMA, RSI, SMA } from "technicalindicators";

export default async function handler(req: any, res: any) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const apiKey = req.headers["x-vercel-health-key"];
  if (apiKey !== process.env.VERCEL_WORKER_KEY) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  try {
    const { symbol, timeframe, candles } = req.body as {
      symbol: string;
      timeframe: string;
      candles: Array<{ timestamp: number; open: number; high: number; low: number; close: number; volume: number }>;
    };

    if (!symbol || !timeframe || !Array.isArray(candles)) {
      return res.status(400).json({ error: "symbol, timeframe, candles required" });
    }

    const result = runBacktest(candles, { symbol, timeframe });
    res.json(result);
  } catch (err: any) {
    console.error("Backtest error:", err.message);
    res.status(500).json({ error: err.message });
  }
}

export function runBacktest(candles: Array<{ timestamp: number; open: number; high: number; low: number; close: number; volume: number }>, opts: { symbol: string; timeframe: string }) {
  const symbol = opts.symbol;
  const timeframe = opts.timeframe;
  const rsiPeriod = 14;
  const stopLossPct = 5;
  const takeProfitPct = 10;

  const closes = candles.map((c) => c.close);
  const highs = candles.map((c) => c.high);
  const lows = candles.map((c) => c.low);

  const rsiValues = RSI.calculate({ period: rsiPeriod, values: closes });
  const rsiMap = new Map<number, number>();
  const offset = candles.length - rsiValues.length;
  rsiValues.forEach((v, i) => rsiMap.set(offset + i, v));

  const trades: Array<{
    entryTime: number;
    exitTime: number;
    side: "LONG" | "SHORT";
    entryPrice: number;
    exitPrice: number;
    pnlPct: number;
  }> = [];

  let position: { side: "LONG" | "SHORT"; entryPrice: number; entryTime: number } | null = null;

  for (let i = offset; i < candles.length; i++) {
    const candle = candles[i];
    const rsi = rsiMap.get(i);
    if (rsi === undefined) continue;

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

    if (!position) {
      if (rsi < 30) {
        position = { side: "LONG", entryPrice: candle.close, entryTime: candle.timestamp };
      } else if (rsi > 70) {
        position = { side: "SHORT", entryPrice: candle.close, entryTime: candle.timestamp };
      }
    }
  }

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

  let cumulative = 0;
  let peak = 0;
  let maxDrawdown = 0;
  for (const t of trades) {
    cumulative += t.pnlPct;
    if (cumulative > peak) peak = cumulative;
    const dd = peak - cumulative;
    if (dd > maxDrawdown) maxDrawdown = dd;
  }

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
  };
}