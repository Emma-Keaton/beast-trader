import type { Context } from "grammy";
import { ensureUser } from "../storage/queries.js";

export async function startCommand(ctx: Context) {
  const chat = ctx.chat;
  if (!chat) {
    await ctx.reply("Could not identify your chat. Please try again in a direct message.");
    return;
  }

  await ensureUser(String(chat.id), {
    username: chat.username ?? undefined,
    firstName: chat.first_name ?? undefined,
    lastName: chat.last_name ?? undefined,
    languageCode: (chat as any).language_code ?? undefined,
  });

  await ctx.reply(
    `👋 Welcome to <b>Beast-Trader Bot</b>\n\n` +
    `Your chat (${chat.id}) is registered. All wallets, settings, orders and summaries are scoped to this chat.\n\n` +
    `<b>Core commands</b>\n` +
    `• /wallet — connect a CEX or DEX wallet\n` +
    `• /mode — switch paper ↔ live trading\n` +
    `• /scan — scan top performers on a chain\n` +
    `• /analyze <symbol> — get an AI trading signal\n` +
    `• /backtest <symbol> <timeframe> — run a vectorized backtest\n` +
    `• /daily — receive today's summary\n` +
    `• /apikeys — how and where to get API keys\n` +
    `• /settings — view and update your preferences\n\n` +
    `<i>Paper trading is the default. No real money moves until you opt into live and pass the readiness checks.</i>`,
    { parse_mode: "HTML" }
  );
}