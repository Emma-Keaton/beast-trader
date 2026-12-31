import { env } from '../lib/config.js'
import { featuresFromCandles } from '../lib/features.js'
import { fetchCexCandles } from '../lib/marketData.js'

export default async function handler(update: any) {
  const message = update.message
  if (!message) return

  const chatId = message.chat.id
  const text = message.text ?? ''
  const parts = text.split(' ')
  const symbol = parts[1]?.toUpperCase()
  if (!symbol) {
    await sdk.api.sendMessage({
      chat_id: chatId,
      text: '❌ Usage: /analyze <symbol>\nExample: /analyze SOL',
      parse_mode: 'HTML',
    })
    return
  }

  await sdk.api.sendMessage({ chat_id: chatId, text: `🧠 Analyzing ${symbol}…`, parse_mode: 'HTML' })

  try {
    // Fetch real market candles
    let features: number[] = [0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5]
    let sourceInfo = 'rules fallback'

    try {
      const candles = await fetchCexCandles(`${symbol}/USDT`, '1h')
      if (candles.length >= 20) {
        features = featuresFromCandles(candles.map((c) => ({ close: c.close, volume: c.volume })))
        sourceInfo = `CCXT/CoinGecko (${candles.length} candles)`
      }
    } catch (err: any) {
      console.error('Market data fetch failed:', err.message)
    }

    // Call Vercel Worker for ONNX inference
    let signal = 'HOLD'
    let probability = 0.5
    let loaded = false

    if (env.VERCEL_WORKER_URL) {
      try {
        const res = await sdk.fetch(`${env.VERCEL_WORKER_URL}/api/infer`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Vercel-Health-Key': env.VERCEL_WORKER_KEY,
          },
          body: JSON.stringify({ chat_id: String(chatId), features: [features] }),
        })

        if (res.ok) {
          const data = await res.json() as { probabilities: number[][]; predictions: number[] }
          const probs = data.probabilities[0] ?? [0.5, 0.5]
          const pred = data.predictions[0] ?? 0
          signal = pred === 1 ? 'LONG' : pred === 2 ? 'SHORT' : 'HOLD'
          probability = probs[pred] ?? probs[0] ?? 0.5
          loaded = true
        }
      } catch (err: any) {
        console.error('Inference failed:', err.message)
      }
    }

    const emojiMap = { LONG: '📈', SHORT: '📉', HOLD: '⏸️' }
    const emoji = emojiMap[signal as keyof typeof emojiMap] ?? '⏸️'

    let reply = `📊 <b>Signal — ${symbol}</b>\n\n`
    reply += `${emoji} <b>${signal}</b>\n`
    reply += `Confidence: ${(probability * 100).toFixed(1)}%\n`
    reply += `Data source: ${sourceInfo}\n`
    reply += `Model: ${loaded ? '✅ ONNX' : '❌ rules fallback'}\n\n`
    reply += '<i>Paper trading by default. Use /mode to switch to live.</i>'

    await sdk.api.sendMessage({ chat_id: chatId, text: reply, parse_mode: 'HTML' })
  } catch (err: any) {
    await sdk.api.sendMessage({
      chat_id: chatId,
      text: `❌ Analysis failed: ${err?.message ?? 'unknown error'}`,
      parse_mode: 'HTML',
    })
  }
}