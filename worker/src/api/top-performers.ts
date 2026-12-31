import { fetchTopPerformers } from "../lib/marketData.js";

export default async function handler(req: any, res: any) {
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const apiKey = req.headers["x-vercel-health-key"];
  if (apiKey !== process.env.VERCEL_WORKER_KEY) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  try {
    const chain = (req.query.chain as string) ?? "solana";
    const limit = Math.max(1, Math.min(50, Number(req.query.limit) || 20));

    const performers = await fetchTopPerformers(chain, limit);

    res.json({
      chain,
      source: chain === "cex" ? "CCXT (Binance)" : "DexScreener + CCXT",
      items: performers.map((p) => ({
        symbol: p.symbol,
        score: p.score,
        price_change_24h: p.change24h,
        volume_24h: p.volume24h,
        liquidity_usd: p.liquidity,
        whale_buy_pressure: p.whaleBuyPressure,
      })),
    });
  } catch (err: any) {
    console.error("Top performers error:", err.message);
    res.status(500).json({ error: err.message });
  }
}