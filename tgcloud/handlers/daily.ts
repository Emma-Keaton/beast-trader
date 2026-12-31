import { env } from '../lib/config.js'

export default async function handler(update: any) {
  const message = update.message
  if (!message) return

  const chatId = message.chat.id

  if (!env.VERCEL_WORKER_URL) {
    await sdk.api.sendMessage({
      chat_id: chatId,
      text: '❌ Vercel worker URL not configured.',
      parse_mode: 'HTML',
    })
    return
  }

  try {
    await sdk.fetch(`${env.VERCEL_WORKER_URL}/api/cron/daily-summary`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Vercel-Health-Key': env.VERCEL_WORKER_KEY,
      },
      body: JSON.stringify({ chat_id: String(chatId) }),
    })

    await sdk.api.sendMessage({
      chat_id: chatId,
      text: '✅ Daily summary generated.',
      parse_mode: 'HTML',
    })
  } catch (err: any) {
    await sdk.api.sendMessage({
      chat_id: chatId,
      text: `❌ Daily summary failed: ${err?.message ?? 'unknown error'}`,
      parse_mode: 'HTML',
    })
  }
}