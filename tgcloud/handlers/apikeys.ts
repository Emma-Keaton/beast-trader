export default async function handler(update: any) {
  const message = update.message
  if (!message) return

  const chatId = message.chat.id

  const reply = `📖 <b>API Key Info</b>\n\nThe bot uses API keys only for CEX trading. DEX wallets sign transactions client-side.\n\n<b>Binance:</b>\n1. Log in → API Management\n2. Create API → name it "beast-trader-bot"\n3. Enable: Spot Trading\n4. Disable: Withdrawals ⚠️\n5. Copy API Key + Secret\n🔗 https://www.binance.com/en/my/api-management\n\n<b>Coinbase:</b>\n1. Go to Coinbase Advanced\n2. Settings → API → Create API Key\n3. Select: Spot trading\n🔗 https://advanced.trade.coinbase.com/settings/api\n\n<b>Security:</b>\n• Keys encrypted at rest\n• Keys never echoed back\n• Withdrawals should stay DISABLED\n\nUse /wallet to connect your exchange.`

  await sdk.api.sendMessage({ chat_id: chatId, text: reply, parse_mode: 'HTML' })
}