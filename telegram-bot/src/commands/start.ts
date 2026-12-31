import { Context } from "grammy";

export async function startCommand(ctx: Context) {
  await ctx.reply(
    `🐉 <b>Welcome to Beast-Trader</b>\n\n` +
    `Your Telegram chat (${ctx.chat.id}) is registered.\n\n` +
    `<b>Core commands</b>\n` +
    `• /wallet — connect a CEX or DEX wallet\n` +
    `• /mode — switch paper ↔ live trading\n` +
    `• /scan — scan top performers on a chain\n` +
    `• /analyze <symbol> — get an AI trading signal\n` +
    `• /backtest <symbol> <timeframe> — run a vectorized backtest\n` +
    `• /scan solana — top performers on Solana\n` +
    `• /addsource @channel — add a Telegram signal source\n` +
    `• /sources — view your signal sources\n` +
    `• /signals — view active AI signals\n` +
    `• /whales — view recent whale movements\n` +
    `• /daily — receive today's summary\n` +
    `• /apikeys — how and where to get API keys\n` +
    `• /admin — admin dashboard (if admin)\n` +
    `• /kill on|off — emergency kill switch\n` +
    `• /settings — view and update your preferences\n` +
    `\n<i>Paper trading is the default. No real money moves until you opt into live and pass the readiness checks.</i>`,
    { parse_mode: "HTML" },
  );
}