import { Context } from "grammy";

export async function dailyCommand(ctx: Context) {
  await ctx.reply(
    `📊 <b>Daily Summary</b>\n\n` +
    `Generating your daily P&L and activity summary...\n` +
    `\nIncludes:\n` +
    `• Today's P&L\n` +
    `• Win rate\n` +
    `• Top/bottom trades\n` +
    `• Whale activity\n` +
    `• Model performance\n`,
    { parse_mode: "HTML" },
  );
}