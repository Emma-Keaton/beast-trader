/**
 * Feature computation for AI model — pure JS
 * Produces 8-element feature vector from market data
 */

import { rsi } from './indicators.js'

export interface MarketFeatures {
  symbol: string
  chain: string
  price: number
  change24h: number
  volume24h: number
  rsi: number
  volatility: number
  volumeToLiq: number
  whaleBuyPressure: number
  features: number[]
}

export function computeFeatures(data: {
  price: number
  change24h: number
  volume24h: number
  liquidity?: number
  whaleBuyPressure?: number
  rsi?: number
}): number[] {
  const change24h = data.change24h ?? 0
  const volume24h = data.volume24h ?? 0
  const liquidity = data.liquidity ?? 1_000_000
  const whalePressure = data.whaleBuyPressure ?? 0
  const rsiVal = data.rsi ?? 50

  const f1 = Math.tanh(change24h / 20)        // price momentum
  const f2 = Math.tanh(rsiVal / 100 - 0.5)     // RSI centered
  const f3 = Math.tanh(Math.log10(volume24h + 1) / 8)  // volume log-scale
  const f4 = whalePressure                     // whale pressure
  const f5 = Math.tanh(change24h / 10)         // short-term momentum
  const f6 = Math.tanh((rsiVal - 50) / 50)     // RSI deviation
  const f7 = Math.tanh(volume24h / liquidity)  // volume-to-liquidity
  const f8 = Math.tanh((change24h + rsiVal) / 40)  // combined signal

  return [f1, f2, f3, f4, f5, f6, f7, f8]
}

export function buildMarketFeatures(input: {
  symbol: string
  chain: string
  price: number
  change24h: number
  volume24h: number
  liquidity?: number
  whaleBuyPressure?: number
  rsi?: number
}): MarketFeatures {
  const features = computeFeatures({
    price: input.price,
    change24h: input.change24h,
    volume24h: input.volume24h,
    liquidity: input.liquidity,
    whaleBuyPressure: input.whaleBuyPressure,
    rsi: input.rsi,
  })

  return {
    symbol: input.symbol,
    chain: input.chain,
    price: input.price,
    change24h: input.change24h,
    volume24h: input.volume24h,
    rsi: input.rsi ?? 50,
    volatility: Math.abs(input.change24h),
    volumeToLiq: input.liquidity ? input.volume24h / input.liquidity : 0,
    whaleBuyPressure: input.whaleBuyPressure ?? 0,
    features,
  }
}

/** Build features from candles (for /analyze and /backtest) */
export function featuresFromCandles(candles: {
  close: number
  volume: number
}[]): number[] {
  if (candles.length < 20) {
    return [0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5]
  }

  const closes = candles.map((c) => c.close)
  const volumes = candles.map((c) => c.volume)
  const latestClose = closes[candles.length - 1]
  const prevClose = closes[candles.length - 2]
  const change24h = ((latestClose - prevClose) / prevClose) * 100
  const avgVolume = volumes.reduce((a, b) => a + b, 0) / volumes.length
  const latestVolume = volumes[candles.length - 1]

  const rsiValues = rsi(closes, 14)
  const rsiVal = rsiValues[rsiValues.length - 1] ?? 50

  return computeFeatures({
    price: latestClose,
    change24h,
    volume24h: latestVolume,
    liquidity: latestVolume * 10,
    whaleBuyPressure: 0,
    rsi: rsiVal,
  })
}