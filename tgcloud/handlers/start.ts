export default async function handler(update: any) {
  const message = update.message
  if (!message) return

  const chatId = message.chat.id

  await sdk.db.run(
    `INSERT OR IGNORE INTO users (chat_id, username, first_name, last_name, language_code, trading_mode)
     VALUES (?, ?, ?, ?, ?, 'paper')`,
    [chatId, message.chat.username ?? null, message.chat.first_name ?? null, message.chat.last_name ?? null, message.chat.language_code ?? null]
  )

  await sdk.api.sendMessage({
    chat_id: chatId,
    text: `👋 Welcome to <b>Beast-Trader Bot</b>\n\nYour chat (${chatId}) is registered. All wallets, settings, orders and summaries are scoped to this chat.\n\n<b>Core commands</b>\n• /wallet — connect a CEX or DEX wallet\n• /mode — switch paper ↔ live trading\n• /scan — scan top performers on a chain\n• /analyze <symbol> — get an AI trading signal\n• /backtest <symbol> <timeframe> — run a vectorized backtest\n• /daily — receive today's summary\n• /apikeys — how and where to get API keys\n• /settings — view and update your preferences\n\n<i>Paper trading is the default. No real money moves until you opt into live and pass the readiness checks.</i>`,
    parse_mode: 'HTML',
  })
}