import { env } from '../lib/config.js'
import { fetchCexCandles } from '../lib/marketData.js'

export default async function handler(update: any) {
  const message = update.message
  if (!message) return

  const chatId = message.chat.id
  const text = message.text ?? ''
  const parts = text.split(' ')
  const symbol = parts[1]?.toUpperCase()
  const timeframe = parts[2] ?? '1h'
  if (!symbol) {
    await sdk.api.sendMessage({
      chat_id: chatId,
      text: '❌ Usage: /backtest <symbol> <timeframe>\nExample: /backtest SOL 1h',
      parse_mode: 'HTML',
    })
    return
  }

  await sdk.api.sendMessage({
    chat_id: chatId,
    text: `⚡ Running backtest for ${symbol} (${timeframe})…`,
    parse_mode: 'HTML',
  })

  try {
    // Fetch real candles directly from Binance/CoinGecko
    let candles: any[] = []
    try {
      candles = await fetchCexCandles(`${symbol}/USDT`, timeframe)
    } catch (err: any) {
      console.error('Candle fetch failed:', err.message)
    }

    if (candles.length < 50) {
      await sdk.api.sendMessage({
        chat_id: chatId,
        text: `❌ Not enough candle data for ${symbol} (${timeframe}).`,
        parse_mode: 'HTML',
      })
      return
    }

    // Run vectorized backtest in pure JS (no ONNX needed for backtest)
    const result = runBacktest(candles, symbol, timeframe)

    let reply = `📈 <b>Backtest — ${symbol} (${timeframe})</b>\n\n`
    reply += `Data: ${candles.length} real candles\n`
    reply += `Trades: ${result.totalTrades}\n`
    reply += `Win rate: ${result.winRate}%\n`
    reply += `Total return: ${result.totalReturnPct}%\n`
    reply += `Max drawdown: ${result.maxDrawdownPct}%\n`
    reply += `Sharpe: ${result.sharpe}\n\n`
    reply += '<i>Based on real market data. Paper trading simulation.</i>'

    await sdk.api.sendMessage({ chat_id: chatId, text: reply, parse_mode: 'HTML' })
  } catch (err: any) {
    await sdk.api.sendMessage({
      chat_id: chatId,
      text: `❌ Backtest failed: ${err?.message ?? 'unknown error'}`,
      parse_mode: 'HTML',
    })
  }
}

function runBacktest(candles: any[], symbol: string, timeframe: string) {
  const rsiPeriod = 14
  const stopLossPct = 5
  const takeProfitPct = 10

  const closes = candles.map((c) => c.close)
  const rsiValues = computeRSI(closes, rsiPeriod)
  const offset = candles.length - rsiValues.length

  const trades: Array<{ side: 'LONG' | 'SHORT'; pnlPct: number }> = []
  let position: { side: 'LONG' | 'SHORT'; entryPrice: number } | null = null

  for (let i = offset; i < candles.length; i++) {
    const candle = candles[i]
    const rsi = rsiValues[i - offset]
    if (rsi === undefined) continue

    if (position) {
      const pnlPct =
        position.side === 'LONG'
          ? ((candle.close - position.entryPrice) / position.entryPrice) * 100
          : ((position.entryPrice - candle.close) / position.entryPrice) * 100

      const hitStop = pnlPct <= -stopLossPct
      const hitTarget = pnlPct >= takeProfitPct
      const reverseSignal =
        (position.side === 'LONG' && rsi > 70) ||
        (position.side === 'SHORT' && rsi < 30)

      if (hitStop || hitTarget || reverseSignal) {
        trades.push({ side: position.side, pnlPct })
        position = null
      }
    }

    if (!position) {
      if (rsi < 30) {
        position = { side: 'LONG', entryPrice: candle.close }
      } else if (rsi > 70) {
        position = { side: 'SHORT', entryPrice: candle.close }
      }
    }
  }

  if (position) {
    const last = candles[candles.length - 1]
    const pnlPct =
      position.side === 'LONG'
        ? ((last.close - position.entryPrice) / position.entryPrice) * 100
        : ((position.entryPrice - last.close) / position.entryPrice) * 100
    trades.push({ side: position.side, pnlPct })
  }

  const totalTrades = trades.length
  const winningTrades = trades.filter((t) => t.pnlPct > 0).length
  const winRate = totalTrades ? (winningTrades / totalTrades) * 100 : 0
  const totalReturnPct = trades.reduce((sum, t) => sum + t.pnlPct, 0)

  let cumulative = 0
  let peak = 0
  let maxDrawdown = 0
  for (const t of trades) {
    cumulative += t.pnlPct
    if (cumulative > peak) peak = cumulative
    const dd = peak - cumulative
    if (dd > maxDrawdown) maxDrawdown = dd
  }

  const returns = trades.map((t) => t.pnlPct / 100)
  const meanRet = returns.length ? returns.reduce((a, b) => a + b, 0) / returns.length : 0
  const variance = returns.length
    ? returns.reduce((a, b) => a + Math.pow(b - meanRet, 2), 0) / returns.length
    : 0
  const stdDev = Math.sqrt(variance)
  const sharpe = stdDev > 0 ? (meanRet / stdDev) * Math.sqrt(252) : 0

  return {
    symbol,
    timeframe,
    totalTrades,
    winRate: Number(winRate.toFixed(2)),
    totalReturnPct: Number(totalReturnPct.toFixed(2)),
    maxDrawdownPct: Number(maxDrawdown.toFixed(2)),
    sharpe: Number(sharpe.toFixed(2)),
  }
}

function computeRSI(values: number[], period: number): number[] {
  const result: number[] = []
  const gains: number[] = []
  const losses: number[] = []

  for (let i = 1; i < values.length; i++) {
    const change = values[i] - values[i - 1]
    gains.push(change > 0 ? change : 0)
    losses.push(change < 0 ? Math.abs(change) : 0)
  }

  let avgGain = gains.slice(0, period).reduce((a, b) => a + b, 0) / period
  let avgLoss = losses.slice(0, period).reduce((a, b) => a + b, 0) / period

  result.push(avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss))

  for (let i = period; i < gains.length; i++) {
    avgGain = (avgGain * (period - 1) + gains[i]) / period
    avgLoss = (avgLoss * (period - 1) + losses[i]) / period
    result.push(avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss))
  }

  return result
}