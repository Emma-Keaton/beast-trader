import type { Context } from "grammy";

export async function backtestCommand(ctx: Context) {
  const chat = ctx.chat;
  if (!chat) return;

  const args = ctx.match ? ctx.match[0] : "";
  const parts = args.split(" ");
  const symbol = parts[1]?.toUpperCase();
  const timeframe = parts[2] ?? "1h";
  if (!symbol) {
    await ctx.reply("❌ Usage: /backtest <symbol> <timeframe>\nExample: /backtest SOL 1h", { parse_mode: "HTML" });
    return;
  }

  await ctx.reply(`⚡ Running backtest for ${symbol} (${timeframe})…`, { parse_mode: "HTML" });

  try {
    const baseUrl = process.env.VERCEL_WORKER_URL;
    if (!baseUrl) {
      await ctx.reply(
        "❌ Vercel worker URL not configured. Set VERCEL_WORKER_URL env var.",
        { parse_mode: "HTML" }
      );
      return;
    }

    // Fetch real market candles from Vercel Worker
    const candleRes = await fetch(`${baseUrl}/api/candles`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Vercel-Health-Key": process.env.VERCEL_WORKER_KEY ?? "",
      },
      body: JSON.stringify({ symbol: `${symbol}/USDT`, timeframe, limit: 500 }),
    });

    let candles: Array<{ timestamp: number; open: number; high: number; low: number; close: number; volume: number }> = [];

    if (candleRes.ok) {
      const candleData = await candleRes.json() as { candles: Array<{ timestamp: number; open: number; high: number; low: number; close: number; volume: number }> };
      candles = candleData.candles ?? [];
    }

    if (candles.length < 50) {
      await ctx.reply(
        `❌ Not enough candle data for ${symbol} (${timeframe}). Try again later or use a different symbol.`,
        { parse_mode: "HTML" }
      );
      return;
    }

    const res = await fetch(`${baseUrl}/api/backtest`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Vercel-Health-Key": process.env.VERCEL_WORKER_KEY ?? "",
      },
      body: JSON.stringify({ chat_id: String(chat.id), symbol, timeframe, candles }),
    });
    if (!res.ok) throw new Error(`API returned ${res.status}`);
    const result = await res.json() as { totalTrades: number; winRate: number; totalReturnPct: number; maxDrawdownPct: number; sharpe: number };

    let text = `📈 <b>Backtest — ${symbol} (${timeframe})</b>\n\n`;
    text += `Data: ${candles.length} real candles from CCXT/CoinGecko\n`;
    text += `Trades: ${result.totalTrades}\n`;
    text += `Win rate: ${result.winRate}%\n`;
    text += `Total return: ${result.totalReturnPct}%\n`;
    text += `Max drawdown: ${result.maxDrawdownPct}%\n`;
    text += `Sharpe: ${result.sharpe}\n\n`;
    text += `<i>Based on real market data. Paper trading simulation.</i>`;

    await ctx.reply(text, { parse_mode: "HTML" });
  } catch (err: any) {
    await ctx.reply(
      `❌ Backtest failed: ${err?.message ?? "unknown error"}`,
      { parse_mode: "HTML" }
    );
  }
}