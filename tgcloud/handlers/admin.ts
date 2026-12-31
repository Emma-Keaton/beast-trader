import { env, isAdmin } from '../lib/config.js'

export default async function handler(update: any) {
  const message = update.message
  if (!message) return

  const chatId = message.chat.id

  if (!isAdmin(chatId)) {
    await sdk.api.sendMessage({
      chat_id: chatId,
      text: '❌ Admin access required.',
      parse_mode: 'HTML',
    })
    return
  }

  const breaker = await sdk.db.get(
    `SELECT enabled, reason, daily_loss_usd, loss_streak FROM circuit_breaker WHERE chat_id = 'global' LIMIT 1`
  )
  const enabled = breaker?.enabled === 1

  let reply = `🔧 <b>Admin Dashboard</b>\n\n`
  reply += `Kill Switch: ${enabled ? '🔴 TRIPPED' : '🟢 ACTIVE'}\n`
  reply += `Reason: ${breaker?.reason ?? 'trading is allowed'}\n`
  reply += `Daily Loss: $${breaker?.daily_loss_usd ?? 0}\n`
  reply += `Loss Streak: ${breaker?.loss_streak ?? 0}\n\n`
  reply += `Commands:\n• /kill on — halt all trading\n• /kill off — resume trading`

  await sdk.api.sendMessage({ chat_id: chatId, text: reply, parse_mode: 'HTML' })
}