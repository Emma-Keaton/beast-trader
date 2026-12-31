/**
 * Beast-Trader Market Data Ingestion
 * 100% FREE sources — no API keys, no bills:
 * - CEX: CCXT public endpoints (Binance, etc.) — no auth for tickers/OHLCV
 * - DEX: DexScreener public API — no auth required
 * - Fallback: CoinGecko public API — no auth required
 */

import { default as ccxt } from "ccxt";

export interface CexTicker {
  symbol: string;
  bid: number;
  ask: number;
  last: number;
  volume: number;
  timestamp: number;
}

export interface CexCandle {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

const CEX_EXCHANGES: Record<string, any> = {};

function getCexExchange(exchangeId: string): any {
  if (!CEX_EXCHANGES[exchangeId]) {
    const ExchangeClass = (ccxt as any)[exchangeId];
    if (!ExchangeClass) throw new Error(`Unsupported CEX exchange: ${exchangeId}`);
    CEX_EXCHANGES[exchangeId] = new ExchangeClass({
      options: { defaultType: "spot" },
      enableRateLimit: true,
    });
  }
  return CEX_EXCHANGES[exchangeId];
}

export async function fetchCexTicker(
  exchangeId: string,
  symbol: string
): Promise<CexTicker> {
  const exchange = getCexExchange(exchangeId);
  const ticker = await exchange.fetchTicker(symbol);
  return {
    symbol: ticker.symbol,
    bid: ticker.bid ?? 0,
    ask: ticker.ask ?? 0,
    last: ticker.last ?? 0,
    volume: ticker.quoteVolume ?? ticker.baseVolume ?? 0,
    timestamp: ticker.timestamp ?? Date.now(),
  };
}

export async function fetchCexCandles(
  exchangeId: string,
  symbol: string,
  timeframe: string = "1h",
  limit: number = 500
): Promise<CexCandle[]> {
  const exchange = getCexExchange(exchangeId);
  const ohlcv = await exchange.fetchOHLCV(symbol, timeframe, undefined, limit);
  return ohlcv.map((c: number[]) => ({
    timestamp: c[0],
    open: c[1],
    high: c[2],
    low: c[3],
    close: c[4],
    volume: c[5],
  }));
}

/** ============ DEX Market Data (DexScreener) ============ */

export interface DexPair {
  symbol: string;
  chain: string;
  pairAddress: string;
  baseToken: string;
  quoteToken: string;
  priceUsd: number;
  priceNative: number;
  change24h: number;
  volume24h: number;
  liquidityUsd: number;
  fdv: number;
  pairUrl: string;
  whaleBuyPressure: number;
}

const DEX_SCREENER_BASE = "https://api.dexscreener.com/latest/dex";

export async function fetchDexTopPerformers(
  chain: string = "solana",
  limit: number = 20
): Promise<DexPair[]> {
  try {
    const url = `${DEX_SCREENER_BASE}/tokens/${chain}`;
    const res = await fetch(url, { headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error(`DexScreener ${chain}: ${res.status}`);

    const data = await res.json() as { pairs?: Array<any> };
    const pairs: DexPair[] = [];

    for (const p of (data.pairs ?? []).slice(0, limit * 3)) {
      const change24h = Number(p.priceChange?.h24 ?? 0);
      const volume24h = Number(p.volume?.h24 ?? 0);
      const liquidity = Number(p.liquidity?.usd ?? 0);
      const priceUsd = Number(p.priceUsd ?? 0);

      const volumeToLiq = liquidity > 0 ? volume24h / liquidity : 0;
      const whaleBuyPressure = Math.tanh((change24h / 100) * volumeToLiq);

      pairs.push({
        symbol: p.baseToken?.symbol ?? p.pairAddress?.slice(0, 6).toUpperCase(),
        chain,
        pairAddress: p.pairAddress,
        baseToken: p.baseToken?.symbol ?? "",
        quoteToken: p.quoteToken?.symbol ?? "",
        priceUsd,
        priceNative: Number(p.priceNative ?? 0),
        change24h,
        volume24h,
        liquidityUsd: liquidity,
        fdv: Number(p.fdv ?? 0),
        pairUrl: p.url,
        whaleBuyPressure,
      });
    }

    pairs.sort(
      (a, b) =>
        b.volume24h * Math.abs(b.change24h) - a.volume24h * Math.abs(a.change24h)
    );

    return pairs.slice(0, limit);
  } catch (err: any) {
    console.error(`DexScreener error (${chain}):`, err.message);
    return [];
  }
}

export async function fetchDexPair(
  chain: string,
  pairAddress: string
): Promise<DexPair | null> {
  try {
    const url = `${DEX_SCREENER_BASE}/pairs/${chain}/${pairAddress}`;
    const res = await fetch(url, { headers: { Accept: "application/json" } });
    if (!res.ok) return null;
    const data = await res.json() as { pair?: any };
    const p = data.pair;
    if (!p) return null;

    const change24h = Number(p.priceChange?.h24 ?? 0);
    const volume24h = Number(p.volume?.h24 ?? 0);
    const liquidity = Number(p.liquidity?.usd ?? 0);
    const volumeToLiq = liquidity > 0 ? volume24h / liquidity : 0;

    return {
      symbol: p.baseToken?.symbol ?? pairAddress.slice(0, 6).toUpperCase(),
      chain,
      pairAddress: p.pairAddress,
      baseToken: p.baseToken?.symbol ?? "",
      quoteToken: p.quoteToken?.symbol ?? "",
      priceUsd: Number(p.priceUsd ?? 0),
      priceNative: Number(p.priceNative ?? 0),
      change24h,
      volume24h,
      liquidityUsd: liquidity,
      fdv: Number(p.fdv ?? 0),
      pairUrl: p.url,
      whaleBuyPressure: Math.tanh((change24h / 100) * volumeToLiq),
    };
  } catch (err: any) {
    console.error(`DexScreener pair error:`, err.message);
    return null;
  }
}

/** ============ Unified Top Performers (CEX + DEX) ============ */

export interface TopPerformer {
  symbol: string;
  chain: string;
  price: number;
  change24h: number;
  volume24h: number;
  liquidity: number;
  score: number;
  whaleBuyPressure: number;
}

export async function fetchTopPerformers(
  chain: string,
  limit: number = 20
): Promise<TopPerformer[]> {
  const results: TopPerformer[] = [];

  if (
    chain === "all" ||
    chain === "solana" ||
    chain === "ethereum" ||
    chain === "base" ||
    chain === "arbitrum" ||
    chain === "bsc" ||
    chain === "polygon"
  ) {
    const dexPairs = await fetchDexTopPerformers(chain, limit);
    for (const p of dexPairs) {
      results.push({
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
      });
    }
  }

  if (chain === "all" || chain === "cex") {
    const cexSymbols = ["BTC/USDT", "ETH/USDT", "SOL/USDT", "BNB/USDT", "XRP/USDT"];
    for (const symbol of cexSymbols) {
      try {
        const ticker = await fetchCexTicker("binance", symbol);
        const change24h = ticker.last > 0 ? ((ticker.last - ticker.bid) / ticker.bid) * 100 : 0;
        results.push({
          symbol: symbol.split("/")[0],
          chain: "cex",
          price: ticker.last,
          change24h,
          volume24h: ticker.volume,
          liquidity: ticker.volume * 10,
          score: Math.round(Math.abs(change24h) * 2 + Math.min(ticker.volume / 1e6, 50)),
          whaleBuyPressure: change24h > 0 ? 0.5 : -0.5,
        });
      } catch (err: any) {
        console.error(`CCXT ticker error ${symbol}:`, err.message);
      }
    }
  }

  results.sort((a, b) => b.score - a.score);
  return results.slice(0, limit);
}

/** ============ Feature Computation for AI Model ============ */

export interface MarketFeatures {
  symbol: string;
  chain: string;
  price: number;
  change24h: number;
  volume24h: number;
  rsi: number;
  volatility: number;
  volumeToLiq: number;
  whaleBuyPressure: number;
  features: number[];
}

export function computeFeatures(data: {
  price: number;
  change24h: number;
  volume24h: number;
  liquidity?: number;
  whaleBuyPressure?: number;
  rsi?: number;
}): number[] {
  const change24h = data.change24h ?? 0;
  const volume24h = data.volume24h ?? 0;
  const liquidity = data.liquidity ?? 1_000_000;
  const whalePressure = data.whaleBuyPressure ?? 0;
  const rsi = data.rsi ?? 50;

  const f1 = Math.tanh(change24h / 20);
  const f2 = Math.tanh(rsi / 100 - 0.5);
  const f3 = Math.tanh(Math.log10(volume24h + 1) / 8);
  const f4 = whalePressure;
  const f5 = Math.tanh(change24h / 10);
  const f6 = Math.tanh((rsi - 50) / 50);
  const f7 = Math.tanh(volume24h / liquidity);
  const f8 = Math.tanh((change24h + rsi) / 40);

  return [f1, f2, f3, f4, f5, f6, f7, f8];
}

export function buildMarketFeatures(input: {
  symbol: string;
  chain: string;
  price: number;
  change24h: number;
  volume24h: number;
  liquidity?: number;
  whaleBuyPressure?: number;
  rsi?: number;
}): MarketFeatures {
  const features = computeFeatures({
    price: input.price,
    change24h: input.change24h,
    volume24h: input.volume24h,
    liquidity: input.liquidity,
    whaleBuyPressure: input.whaleBuyPressure,
    rsi: input.rsi,
  });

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
  };
}

/** ============ CoinGecko — 100% Free Fallback (no API key) ============ */

const COINGECKO_BASE = "https://api.coingecko.com/api/v3";

export interface CgCoin {
  id: string;
  symbol: string;
  name: string;
  current_price: number;
  price_change_percentage_24h: number;
  total_volume: number;
  market_cap: number;
}

const CG_SYMBOL_MAP: Record<string, string> = {
  BTC: "bitcoin",
  ETH: "ethereum",
  SOL: "solana",
  BNB: "binancecoin",
  XRP: "ripple",
  ADA: "cardano",
  DOGE: "dogecoin",
  AVAX: "avalanche-2",
  DOT: "polkadot",
  MATIC: "polygon",
};

export async function fetchCgTicker(symbol: string): Promise<CexTicker> {
  const id = CG_SYMBOL_MAP[symbol.toUpperCase()] ?? symbol.toLowerCase();
  const res = await fetch(
    `${COINGECKO_BASE}/coins/markets?vs_currency=usd&ids=${id}&order=market_cap_desc&per_page=1&page=1&sparkline=false`,
    { headers: { Accept: "application/json" } }
  );
  if (!res.ok) throw new Error(`CoinGecko ${symbol}: ${res.status}`);
  const data = await res.json() as { pairs?: Array<any> };
  const coin = (data as CgCoin[])[0];
  if (!coin) throw new Error(`CoinGecko: no data for ${symbol}`);
  return {
    symbol: coin.symbol.toUpperCase(),
    bid: coin.current_price,
    ask: coin.current_price,
    last: coin.current_price,
    volume: coin.total_volume,
    timestamp: Date.now(),
  };
}

export async function fetchCgCandles(
  symbol: string,
  timeframe: string = "1h",
  limit: number = 500
): Promise<CexCandle[]> {
  const id = CG_SYMBOL_MAP[symbol.split("/")[0].toUpperCase()] ?? symbol.toLowerCase();
  const days = timeframe === "1h" ? 1 : timeframe === "4h" ? 2 : timeframe === "1d" ? 7 : 30;
  const res = await fetch(
    `${COINGECKO_BASE}/coins/${id}/market_chart?vs_currency=usd&days=${days}`,
    { headers: { Accept: "application/json" } }
  );
  if (!res.ok) throw new Error(`CoinGecko chart ${symbol}: ${res.status}`);
  const data = await res.json() as any;
  const prices: number[][] = (data as { prices?: number[][] }).prices ?? [];
  const volumes: number[][] = (data as { total_volumes?: number[][] }).total_volumes ?? [];

  const candles: CexCandle[] = [];
  const step = Math.max(1, Math.floor(prices.length / limit));
  for (let i = step; i < prices.length; i += step) {
    const [ts, close] = prices[i];
    const [_, vol] = volumes[i] ?? [ts, 0];
    const prev = prices[i - step];
    const open = prev ? prev[1] : close;
    const high = Math.max(open, close);
    const low = Math.min(open, close);
    candles.push({ timestamp: ts, open, high, low, close, volume: vol });
  }
  return candles;
}

export async function fetchCexTickerWithFallback(
  symbol: string,
  preferExchange: string = "binance"
): Promise<CexTicker> {
  try {
    return await fetchCexTicker(preferExchange, symbol);
  } catch (err: any) {
    console.error(`CCXT fallback to CoinGecko for ${symbol}:`, err.message);
    return await fetchCgTicker(symbol);
  }
}

export async function fetchCexCandlesWithFallback(
  symbol: string,
  timeframe: string = "1h",
  limit: number = 500
): Promise<CexCandle[]> {
  try {
    return await fetchCexCandles("binance", symbol, timeframe, limit);
  } catch (err: any) {
    console.error(`CCXT fallback to CoinGecko for ${symbol}:`, err.message);
    return await fetchCgCandles(symbol, timeframe, limit);
  }
}

