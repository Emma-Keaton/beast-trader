import { fetchTopPerformers } from '../lib/marketData.js'

export default async function handler(update: any) {
  const message = update.message
  if (!message) return

  const chatId = message.chat.id
  const text = message.text ?? ''
  const parts = text.split(' ')
  const chain = (parts[1] ?? 'solana').toLowerCase()

  await sdk.api.sendMessage({ chat_id: chatId, text: '🔍 Scanning top performers…', parse_mode: 'HTML' })

  try {
    const performers = await fetchTopPerformers(chain, 10)

    if (performers.length === 0) {
      await sdk.api.sendMessage({
        chat_id: chatId,
        text: `📊 <b>Top Performers — ${chain.toUpperCase()}</b>\n\nNo data available right now.`,
        parse_mode: 'HTML',
      })
      return
    }

    let reply = `📊 <b>Top Performers — ${chain.toUpperCase()}</b>\n\n`
    for (const p of performers) {
      const emoji = p.change24h >= 0 ? '📈' : '📉'
      reply += `${emoji} <b>${p.symbol}</b> — score ${p.score} | 24h: ${p.change24h >= 0 ? '+' : ''}${p.change24h.toFixed(1)}% | Vol: $${(p.volume24h / 1e6).toFixed(1)}M\n`
    }
    reply += '\nUse /analyze <symbol> for a trading signal on any of these.'

    await sdk.api.sendMessage({ chat_id: chatId, text: reply, parse_mode: 'HTML' })
  } catch (err: any) {
    await sdk.api.sendMessage({
      chat_id: chatId,
      text: `❌ Scan failed: ${err?.message ?? 'unknown error'}`,
      parse_mode: 'HTML',
    })
  }
}