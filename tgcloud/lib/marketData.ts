/**
 * Beast-Trader Market Data — 100% FREE, pure JS, no API keys
 * Uses public REST APIs only. Runs inside Telegram Serverless V8 sandbox.
 */

export interface CexTicker {
  symbol: string
  bid: number
  ask: number
  last: number
  volume: number
  timestamp: number
}

export interface CexCandle {
  timestamp: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}

export interface DexPair {
  symbol: string
  chain: string
  pairAddress: string
  baseToken: string
  quoteToken: string
  priceUsd: number
  change24h: number
  volume24h: number
  liquidityUsd: number
  whaleBuyPressure: number
}

export interface TopPerformer {
  symbol: string
  chain: string
  price: number
  change24h: number
  volume24h: number
  liquidity: number
  score: number
  whaleBuyPressure: number
}

/** ============ CEX: Binance Public API (no auth) ============ */

const BINANCE_BASE = 'https://api.binance.com/api/v3'

export async function fetchBinanceTicker(symbol: string): Promise<CexTicker> {
  const res = await fetch(`${BINANCE_BASE}/ticker/24hr?symbol=${symbol}`)
  if (!res.ok) throw new Error(`Binance ticker ${symbol}: ${res.status}`)
  const t = await res.json()
  return {
    symbol: t.symbol,
    bid: Number(t.bidPrice),
    ask: Number(t.askPrice),
    last: Number(t.lastPrice),
    volume: Number(t.volume),
    timestamp: Number(t.closeTime),
  }
}

export async function fetchBinanceCandles(
  symbol: string,
  interval: string = '1h',
  limit: number = 500
): Promise<CexCandle[]> {
  const res = await fetch(
    `${BINANCE_BASE}/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`
  )
  if (!res.ok) throw new Error(`Binance candles ${symbol}: ${res.status}`)
  const klines = await res.json()
  return klines.map((c: any[]) => ({
    timestamp: Number(c[0]),
    open: Number(c[1]),
    high: Number(c[2]),
    low: Number(c[3]),
    close: Number(c[4]),
    volume: Number(c[5]),
  }))
}
/** ============ CoinGecko Public API (free fallback, no key) ============ */

const CG_BASE = 'https://api.coingecko.com/api/v3'

const CG_SYMBOL_MAP: Record<string, string> = {
  BTC: 'bitcoin',
  ETH: 'ethereum',
  SOL: 'solana',
  BNB: 'binancecoin',
  XRP: 'ripple',
  ADA: 'cardano',
  DOGE: 'dogecoin',
  AVAX: 'avalanche-2',
  DOT: 'polkadot',
  MATIC: 'polygon',
}

export async function fetchCoinGeckoTicker(symbol: string): Promise<CexTicker> {
  const id = CG_SYMBOL_MAP[symbol.toUpperCase()] ?? symbol.toLowerCase()
  const res = await fetch(
    `${CG_BASE}/coins/markets?vs_currency=usd&ids=${id}&order=market_cap_desc&per_page=1&page=1&sparkline=false`
  )
  if (!res.ok) throw new Error(`CoinGecko ${symbol}: ${res.status}`)
  const data = await res.json()
  const coin = (data as any[])[0]
  if (!coin) throw new Error(`CoinGecko: no data for ${symbol}`)
  return {
    symbol: coin.symbol.toUpperCase(),
    bid: coin.current_price,
    ask: coin.current_price,
    last: coin.current_price,
    volume: coin.total_volume,
    timestamp: Date.now(),
  }
}

export async function fetchCoinGeckoCandles(
  symbol: string,
  days: number = 1
): Promise<CexCandle[]> {
  const id = CG_SYMBOL_MAP[symbol.split('/')[0].toUpperCase()] ?? symbol.toLowerCase()
  const res = await fetch(
    `${CG_BASE}/coins/${id}/market_chart?vs_currency=usd&days=${days}`
  )
  if (!res.ok) throw new Error(`CoinGecko chart ${symbol}: ${res.status}`)
  const data = await res.json()
  const prices: number[][] = data.prices ?? []
  const volumes: number[][] = data.total_volumes ?? []

  const candles: CexCandle[] = []
  const step = Math.max(1, Math.floor(prices.length / 500))
  for (let i = step; i < prices.length; i += step) {
    const [ts, close] = prices[i]
    const [_, vol] = volumes[i] ?? [ts, 0]
    const prev = prices[i - step]
    const open = prev ? prev[1] : close
    candles.push({
      timestamp: Number(ts),
      open: Number(open),
      high: Math.max(Number(open), Number(close)),
      low: Math.min(Number(open), Number(close)),
      close: Number(close),
      volume: Number(vol),
    })
  }
  return candles
}

/** Unified CEX ticker with CoinGecko fallback */
export async function fetchCexTicker(symbol: string): Promise<CexTicker> {
  try {
    return await fetchBinanceTicker(symbol)
  } catch (err: any) {
    console.error(`Binance fallback to CoinGecko for ${symbol}:`, err.message)
    return await fetchCoinGeckoTicker(symbol)
  }
}

/** Unified CEX candles with CoinGecko fallback */
export async function fetchCexCandles(symbol: string, interval: string = '1h'): Promise<CexCandle[]> {
  try {
    return await fetchBinanceCandles(symbol, interval, 500)
  } catch (err: any) {
    console.error(`Binance fallback to CoinGecko for ${symbol}:`, err.message)
    return await fetchCoinGeckoCandles(symbol, interval === '1h' ? 1 : 7)
  }
}
/** ============ DEX: DexScreener Public API (no auth) ============ */

const DEX_BASE = 'https://api.dexscreener.com/latest/dex'

export async function fetchDexTopPerformers(
  chain: string = 'solana',
  limit: number = 20
): Promise<TopPerformer[]> {
  try {
    const res = await fetch(`${DEX_BASE}/tokens/${chain}`, {
      headers: { Accept: 'application/json' },
    })
    if (!res.ok) throw new Error(`DexScreener ${chain}: ${res.status}`)
    const data = await res.json()
    const pairs: DexPair[] = []

    for (const p of (data.pairs ?? []).slice(0, limit * 3)) {
      const change24h = Number(p.priceChange?.h24 ?? 0)
      const volume24h = Number(p.volume?.h24 ?? 0)
      const liquidity = Number(p.liquidity?.usd ?? 0)
      const priceUsd = Number(p.priceUsd ?? 0)
      const volumeToLiq = liquidity > 0 ? volume24h / liquidity : 0
      const whaleBuyPressure = Math.tanh((change24h / 100) * volumeToLiq)

      pairs.push({
        symbol: p.baseToken?.symbol ?? p.pairAddress?.slice(0, 6).toUpperCase(),
        chain,
        pairAddress: p.pairAddress,
        baseToken: p.baseToken?.symbol ?? '',
        quoteToken: p.quoteToken?.symbol ?? '',
        priceUsd,
        change24h,
        volume24h,
        liquidityUsd: liquidity,
        whaleBuyPressure,
      })
    }

    pairs.sort(
      (a, b) =>
        b.volume24h * Math.abs(b.change24h) - a.volume24h * Math.abs(a.change24h)
    )

    return pairs
      .slice(0, limit)
      .map((p) => ({
        symbol: p.symbol,
        chain: p.chain,
        price: p.priceUsd,
        change24h: p.change24h,
        volume24h: p.volume24h,
        liquidity: p.liquidityUsd,
        score: Math.round(
          Math.abs(p.change24h) * 2 +
            Math.min(p.volume24h / 1e6, 50) +
            Math.min(p.liquidityUsd / 1e6, 30) +
            (p.whaleBuyPressure > 0 ? 10 : -10)
        ),
        whaleBuyPressure: p.whaleBuyPressure,
      }))
  } catch (err: any) {
    console.error(`DexScreener error (${chain}):`, err.message)
    return []
  }
}

/** ============ Unified Top Performers ============ */

export async function fetchTopPerformers(
  chain: string,
  limit: number = 20
): Promise<TopPerformer[]> {
  const results: TopPerformer[] = []

  if (
    chain === 'all' ||
    chain === 'solana' ||
    chain === 'ethereum' ||
    chain === 'base' ||
    chain === 'arbitrum' ||
    chain === 'bsc' ||
    chain === 'polygon'
  ) {
    const dex = await fetchDexTopPerformers(chain, limit)
    results.push(...dex)
  }

  if (chain === 'all' || chain === 'cex') {
    const cexSymbols = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT']
    for (const symbol of cexSymbols) {
      try {
        const ticker = await fetchBinanceTicker(symbol)
        const change24h = ticker.last > 0 ? ((ticker.last - ticker.bid) / ticker.bid) * 100 : 0
        results.push({
          symbol: symbol.replace('USDT', ''),
          chain: 'cex',
          price: ticker.last,
          change24h,
          volume24h: ticker.volume,
          liquidity: ticker.volume * 10,
          score: Math.round(Math.abs(change24h) * 2 + Math.min(ticker.volume / 1e6, 50)),
          whaleBuyPressure: change24h > 0 ? 0.5 : -0.5,
        })
      } catch (err: any) {
        console.error(`Binance ticker error ${symbol}:`, err.message)
      }
    }
  }

  results.sort((a, b) => b.score - a.score)
  return results.slice(0, limit)
}