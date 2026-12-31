import { fetchCexCandlesWithFallback } from "../lib/marketData.js";

export default async function handler(req: any, res: any) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const apiKey = req.headers["x-vercel-health-key"];
  if (apiKey !== process.env.VERCEL_WORKER_KEY) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  try {
    const {
      exchange_id = "binance",
      symbol,
      timeframe = "1h",
      limit = 500,
    } = req.body as {
      exchange_id?: string;
      symbol: string;
      timeframe?: string;
      limit?: number;
    };

    if (!symbol) {
      return res.status(400).json({ error: "symbol required" });
    }

    const candles = await fetchCexCandlesWithFallback(
      symbol,
      timeframe,
      Math.max(50, Math.min(1000, limit))
    );

    res.json({
      symbol,
      exchange_id: exchange_id,
      timeframe,
      count: candles.length,
      source: "CCXT (Binance) + CoinGecko fallback",
      candles,
    });
  } catch (err: any) {
    console.error("Candles error:", err.message);
    res.status(500).json({ error: err.message });
  }
}