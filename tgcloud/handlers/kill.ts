import { isAdmin } from '../lib/config.js'

export default async function handler(update: any) {
  const message = update.message
  if (!message) return

  const chatId = message.chat.id
  const text = message.text ?? ''
  const parts = text.split(' ')
  const action = parts[1]?.toLowerCase()

  if (!isAdmin(chatId)) {
    await sdk.api.sendMessage({
      chat_id: chatId,
      text: '❌ Admin access required.',
      parse_mode: 'HTML',
    })
    return
  }

  if (action === 'on') {
    await sdk.db.run(
      `INSERT OR REPLACE INTO circuit_breaker (chat_id, enabled, reason, tripped_at, updated_at)
       VALUES ('global', 1, 'Emergency kill switch via /kill on', datetime('now'), datetime('now'))`
    )
    await sdk.api.sendMessage({
      chat_id: chatId,
      text: '🔴 <b>Kill Switch ACTIVATED</b>\n\nAll trading halted for all users.\nUse /kill off to resume.',
      parse_mode: 'HTML',
    })
    return
  }

  if (action === 'off') {
    await sdk.db.run(
      `UPDATE circuit_breaker SET enabled = 0, reason = NULL, updated_at = datetime('now') WHERE chat_id = 'global'`
    )
    await sdk.api.sendMessage({
      chat_id: chatId,
      text: '🟢 <b>Kill Switch DEACTIVATED</b>\n\nTrading re-enabled for all users.',
      parse_mode: 'HTML',
    })
    return
  }

  const breaker = await sdk.db.get(
    `SELECT enabled FROM circuit_breaker WHERE chat_id = 'global' LIMIT 1`
  )
  const enabled = breaker?.enabled === 1

  await sdk.api.sendMessage({
    chat_id: chatId,
    text: `Usage: /kill on|off\n\nCurrent: ${enabled ? '🔴 TRIPPED' : '🟢 ACTIVE'}`,
    parse_mode: 'HTML',
  })
}