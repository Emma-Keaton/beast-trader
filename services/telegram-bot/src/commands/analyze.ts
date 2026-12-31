import type { Context } from "grammy";

export async function analyzeCommand(ctx: Context) {
  const chat = ctx.chat;
  if (!chat) return;

  const args = ctx.match ? ctx.match[0] : "";
  const symbol = args.split(" ")[1]?.toUpperCase();
  if (!symbol) {
    await ctx.reply("❌ Usage: /analyze <symbol>\nExample: /analyze SOL", { parse_mode: "HTML" });
    return;
  }

  await ctx.reply(`🧠 Analyzing ${symbol}…`, { parse_mode: "HTML" });

  try {
    const baseUrl = process.env.VERCEL_WORKER_URL;
    if (!baseUrl) {
      await ctx.reply(
        "❌ Vercel worker URL not configured. Set VERCEL_WORKER_URL env var.",
        { parse_mode: "HTML" }
      );
      return;
    }

    // Fetch real market data from Vercel Worker candles endpoint
    let features: number[] = [0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5];
    let sourceInfo = "rules fallback";

    try {
      const candleRes = await fetch(`${baseUrl}/api/candles`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Vercel-Health-Key": process.env.VERCEL_WORKER_KEY ?? "",
        },
        body: JSON.stringify({ exchange_id: "binance", symbol: `${symbol}/USDT`, timeframe: "1h", limit: 100 }),
      });

      if (candleRes.ok) {
        const candleData = await candleRes.json() as { candles: Array<{ close: number; volume: number }> };
        const candles = candleData.candles ?? [];
        if (candles.length >= 20) {
          const closes = candles.map((c) => c.close);
          const volumes = candles.map((c) => c.volume);
          const latestClose = closes[candles.length - 1];
          const prevClose = closes[candles.length - 2];
          const change24h = ((latestClose - prevClose) / prevClose) * 100;
          const avgVolume = volumes.reduce((a, b) => a + b, 0) / volumes.length;
          const latestVolume = volumes[candles.length - 1];

          // Simple RSI approximation
          const gains: number[] = [];
          const losses: number[] = [];
          for (let i = 1; i < closes.length; i++) {
            const diff = closes[i] - closes[i - 1];
            if (diff > 0) gains.push(diff);
            else losses.push(Math.abs(diff));
          }
          const avgGain = gains.length ? gains.reduce((a, b) => a + b, 0) / gains.length : 0;
          const avgLoss = losses.length ? losses.reduce((a, b) => a + b, 0) / losses.length : 0;
          const rs = avgLoss > 0 ? avgGain / avgLoss : 1;
          const rsi = 100 - 100 / (1 + rs);

          // Compute 8 features
          features = [
            Math.tanh(change24h / 20),           // f1: price momentum
            Math.tanh(rsi / 100 - 0.5),           // f2: RSI centered
            Math.tanh(Math.log10(latestVolume + 1) / 8), // f3: volume log-scale
            0,                                     // f4: whale pressure (no on-chain data yet)
            Math.tanh(change24h / 10),            // f5: short-term momentum
            Math.tanh((rsi - 50) / 50),           // f6: RSI deviation
            Math.tanh(latestVolume / Math.max(avgVolume, 1)), // f7: volume spike
            Math.tanh((change24h + rsi) / 40),    // f8: combined signal
          ];
          sourceInfo = `CCXT (${candles.length} candles)`;
        }
      }
    } catch (err: any) {
      // Fall back to default features if market data unavailable
      console.error("Market data fetch failed:", err.message);
    }

    const res = await fetch(`${baseUrl}/api/infer`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Vercel-Health-Key": process.env.VERCEL_WORKER_KEY ?? "",
      },
      body: JSON.stringify({ chat_id: String(chat.id), features: [features] }),
    });
    if (!res.ok) throw new Error(`API returned ${res.status}`);
    const data = await res.json() as { signal?: string; probability?: number; loaded?: boolean };

    const signalEmojiMap = { LONG: "📈", SHORT: "📉", HOLD: "⏸️" } as Record<string, string>;
    const signal = data.signal ?? "HOLD";
    const signalEmoji = signalEmojiMap[signal] ?? "⏸️";

    let text = `📊 <b>Signal — ${symbol}</b>\n\n`;
    text += `${signalEmoji} <b>${signal}</b>\n`;
    text += `Confidence: ${((data.probability ?? 0.5) * 100).toFixed(1)}%\n`;
    text += `Data source: ${sourceInfo}\n`;
    text += `Model loaded: ${data.loaded ? "✅" : "❌ (rules fallback)"}\n\n`;
    text += `<i>Paper trading by default. Use /mode to switch to live.</i>`;

    await ctx.reply(text, { parse_mode: "HTML" });
  } catch (err: any) {
    await ctx.reply(
      `❌ Analysis failed: ${err?.message ?? "unknown error"}`,
      { parse_mode: "HTML" }
    );
  }
}