import { Context } from "grammy";

export async function backtestCommand(ctx: Context) {
  await ctx.reply(
    `⚡ <b>Backtest</b>\n\n` +
    `Usage: /backtest SOL 1h\n` +
    `Example: /backtest SOL 1h — run backtest on SOL 1h candles\n` +
    `\nFetches real candles and runs vectorized RSI backtest.\n` +
    `Results: win rate, total return, max drawdown, Sharpe ratio.\n`,
    { parse_mode: "HTML" },
  );
}