/**
 * Pure-JS Technical Indicators — no native deps, runs in Telegram Serverless V8 sandbox
 */

export function sma(values: number[], period: number): number[] {
  const result: number[] = []
  for (let i = period - 1; i < values.length; i++) {
    const sum = values.slice(i - period + 1, i + 1).reduce((a, b) => a + b, 0)
    result.push(sum / period)
  }
  return result
}

export function ema(values: number[], period: number): number[] {
  const result: number[] = []
  const k = 2 / (period + 1)
  let emaPrev = values.slice(0, period).reduce((a, b) => a + b, 0) / period
  result.push(emaPrev)
  for (let i = period; i < values.length; i++) {
    emaPrev = values[i] * k + emaPrev * (1 - k)
    result.push(emaPrev)
  }
  return result
}

export function rsi(values: number[], period: number = 14): number[] {
  const result: number[] = []
  const gains: number[] = []
  const losses: number[] = []

  for (let i = 1; i < values.length; i++) {
    const change = values[i] - values[i - 1]
    gains.push(change > 0 ? change : 0)
    losses.push(change < 0 ? Math.abs(change) : 0)
  }

  // Initial average
  let avgGain = gains.slice(0, period).reduce((a, b) => a + b, 0) / period
  let avgLoss = losses.slice(0, period).reduce((a, b) => a + b, 0) / period

  const rsiFirst = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss)
  result.push(rsiFirst)

  for (let i = period; i < gains.length; i++) {
    avgGain = (avgGain * (period - 1) + gains[i]) / period
    avgLoss = (avgLoss * (period - 1) + losses[i]) / period
    const rsiVal = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss)
    result.push(rsiVal)
  }

  return result
}

export function macd(
  values: number[],
  fast: number = 12,
  slow: number = 26,
  signal: number = 9
) {
  const emaFast = ema(values, fast)
  const emaSlow = ema(values, slow)
  const offset = slow - fast
  const macdLine: number[] = []
  for (let i = 0; i < emaSlow.length; i++) {
    macdLine.push(emaFast[i + offset] - emaSlow[i])
  }
  const signalLine = ema(macdLine, signal)
  const histogram: number[] = []
  for (let i = 0; i < signalLine.length; i++) {
    histogram.push(macdLine[i] - signalLine[i])
  }
  return { macdLine, signalLine, histogram }
}

export function bollingerBands(values: number[], period: number = 20, stdDev: number = 2) {
  const smaValues = sma(values, period)
  const bands: { upper: number; middle: number; lower: number }[] = []
  for (let i = 0; i < smaValues.length; i++) {
    const window = values.slice(i, i + period)
    const mean = smaValues[i]
    const variance =
      window.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / period
    const std = Math.sqrt(variance)
    bands.push({
      upper: mean + stdDev * std,
      middle: mean,
      lower: mean - stdDev * std,
    })
  }
  return bands
}