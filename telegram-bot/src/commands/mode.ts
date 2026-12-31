import { Context } from "grammy";

export async function modeCommand(ctx: Context) {
  await ctx.reply(
    `📊 <b>Trading Mode</b>\n\n` +
    `Current mode: <b>Paper</b> — no real money moves.\n\n` +
    `Commands:\n` +
    `• /mode live — switch to LIVE trading (requires readiness checks)\n` +
    `• /mode paper — switch back to PAPER trading\n` +
    `\n⚠️ Live trading requires: kill switch enabled, wallet connected, risk limits set.`,
    { parse_mode: "HTML" },
  );
}