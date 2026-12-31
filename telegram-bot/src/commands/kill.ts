import { Context } from "grammy";

export async function killCommand(ctx: Context) {
  await ctx.reply(
    `🔴 <b>Kill Switch</b>\n\n` +
    `Usage: /kill on — halt all trading\n` +
    `Usage: /kill off — resume trading\n` +
    `\nCurrent status: <b>ACTIVE</b>\n\n` +
    `⚠️ Kill switch halts ALL trading globally across all users. Use only in emergency.\n`,
    { parse_mode: "HTML" },
  );
}