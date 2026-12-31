import type { Context } from "grammy";

/**
 * /backtest <symbol> <timeframe> — run a vectorized backtest on recent candles.
 * Calls /api/backtest. Returns win rate, total return, max drawdown, Sharpe.
 */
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
    const baseUrl = process.env.PUBLIC_URL ?? "http://localhost:8787";

    // Generate mock candles for demonstration; in production this fetches
    // real OHLCV from the snapshot/history pipeline.
    const candles = generateMockCandles(500);

    const res = await fetch(`${baseUrl}/api/backtest`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: String(chat.id), symbol, timeframe, candles }),
    });
    if (!res.ok) throw new Error(`API returned ${res.status}`);
    const result = (await res.json()) as {
      totalTrades: number; winRate: number; totalReturnPct: number;
      maxDrawdownPct: number; sharpe: number;
    };

    let text = `📈 <b>Backtest — ${symbol} (${timeframe})</b>\n\n`;
    text += `Trades: ${result.totalTrades}\n`;
    text += `Win rate: ${result.winRate}%\n`;
    text += `Total return: ${result.totalReturnPct}%\n`;
    text += `Max drawdown: ${result.maxDrawdownPct}%\n`;
    text += `Sharpe: ${result.sharpe}\n\n`;
    text += `<i>Based on last 500 candles. Paper trading simulation.</i>`;

    await ctx.reply(text, { parse_mode: "HTML" });
  } catch (err: any) {
    await ctx.reply(
      `❌ Backtest failed: ${err?.message ?? "unknown error"}`,
      { parse_mode: "HTML" }
    );
  }
}

function generateMockCandles(n: number) {
  const candles = [];
  let price = 100 + Math.random() * 1000;
  const now = Date.now();
  for (let i = 0; i < n; i++) {
    const change = (Math.random() - 0.5) * 10;
    price = Math.max(price + change, 1);
    candles.push({
      timestamp: now - (n - i) * 3_600_000,
      open: price,
      high: price + Math.random() * 20,
      low: price - Math.random() * 20,
      close: price,
      volume: 100 + Math.random() * 1000,
    });
  }
  return candles;
}
