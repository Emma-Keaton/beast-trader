import { env } from '../lib/config.js'

export default async function handler(update: any) {
  const message = update.message
  if (!message) return

  const chatId = message.chat.id
  const text = message.text ?? ''
  const parts = text.split(' ')
  const target = parts[1]?.toLowerCase()

  const user = await sdk.db.get(
    `SELECT trading_mode FROM users WHERE chat_id = ?`,
    [chatId]
  )
  const current = user?.trading_mode ?? 'paper'

  if (target === 'live') {
    if (!env.LIVE_TRADING_ENABLED) {
      await sdk.api.sendMessage({
        chat_id: chatId,
        text: '❌ Cannot switch to live: deployment kill switch not enabled.',
        parse_mode: 'HTML',
      })
      return
    }
  }

  await sdk.db.run(
    `UPDATE users SET trading_mode = ?, updated_at = CURRENT_TIMESTAMP WHERE chat_id = ?`,
    [target === 'live' ? 'live' : 'paper', chatId]
  )

  await sdk.api.sendMessage({
    chat_id: chatId,
    text: target === 'live'
      ? '🔴 <b>Switched to LIVE trading.</b> Real orders will be sent to connected venues.\n⚠️ Real money is at risk.'
      : '🟢 <b>Switched to PAPER trading.</b> No real orders will be sent. Safe to experiment.',
    parse_mode: 'HTML',
  })
}