import { Context } from "grammy";

export async function adminCommand(ctx: Context) {
  await ctx.reply(
    `🔧 <b>Admin Dashboard</b>\n\n` +
    `Commands:\n` +
    `• /kill on — halt all trading\n` +
    `• /kill off — resume trading\n` +
    `• /admin — this dashboard\n` +
    `\nAdmin features:\n` +
    `• Kill switch (global kill for all users)\n` +
    `• Circuit breaker status\n` +
    `• Model registry status\n` +
    `• System health\n`,
    { parse_mode: "HTML" },
  );
}