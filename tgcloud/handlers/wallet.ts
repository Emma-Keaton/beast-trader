export default async function handler(update: any) {
  const message = update.message
  if (!message) return

  const chatId = message.chat.id
  const text = message.text ?? ''

  await sdk.db.run(
    `INSERT OR IGNORE INTO users (chat_id, username, first_name, last_name, language_code, trading_mode)
     VALUES (?, ?, ?, ?, ?, 'paper')`,
    [chatId, message.chat.username ?? null, message.chat.first_name ?? null, message.chat.last_name ?? null, message.chat.language_code ?? null]
  )

  const wallets = await sdk.db.all(
    `SELECT chain, label, wallet_type, address, has_api_key FROM user_wallets WHERE chat_id = ?`,
    [chatId]
  )

  let reply = '🔐 <b>Wallet Connection</b>\n\n'
  reply += 'Connect either a <b>CEX wallet</b> (exchange account via API keys) or a <b>DEX wallet</b> (your own self-custody wallet).\n\n'

  if (wallets.length === 0) {
    reply += 'No wallets connected yet.\n\n'
  } else {
    reply += '<b>Connected wallets:</b>\n'
    for (const w of wallets) {
      const typeLabel = w.wallet_type === 'cex' ? '🏦 CEX' : '🦊 DEX'
      const hasKey = w.has_api_key ? ' • API key stored' : ''
      reply += `• ${typeLabel} ${w.chain.toUpperCase()} — ${String(w.address).slice(0, 6)}…${String(w.address).slice(-4)}${hasKey}\n`
    }
    reply += '\n'
  }

  reply += '<b>Add a wallet:</b>\n\n'
  reply += '<b>DEX wallet (you hold the keys)</b>\nThe bot builds an unsigned transaction; your wallet app opens to sign it.\n'
  reply += '• Phantom (Solana)\n• Solflare (Solana)\n• MetaMask (Ethereum)\n• Trust Wallet (Multi-chain)\n\n'
  reply += '<b>CEX wallet (exchange holds your funds)</b>\nConnect via API keys (spot only, withdrawals disabled recommended).\n'
  reply += '• Binance • Coinbase • Bybit • OKX\n\n'
  reply += 'Use /apikeys for step-by-step setup guides.'

  await sdk.api.sendMessage({ chat_id: chatId, text: reply, parse_mode: 'HTML' })
}