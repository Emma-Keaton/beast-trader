export const env = {
  BOT_TOKEN: process.env.BOT_TOKEN ?? '',
  VERCEL_WORKER_URL: process.env.VERCEL_WORKER_URL ?? '',
  VERCEL_WORKER_KEY: process.env.VERCEL_WORKER_KEY ?? '',
  LIVE_TRADING_ENABLED: process.env.LIVE_TRADING_ENABLED === 'true',
  NETWORK: process.env.NETWORK ?? 'mainnet',
  ADMIN_CHAT_IDS: (process.env.ADMIN_CHAT_IDS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  MAX_DAILY_LOSS_USD: Number(process.env.MAX_DAILY_LOSS_USD ?? 50),
  MAX_LOSS_STREAK: Number(process.env.MAX_LOSS_STREAK ?? 5),
  WHALE_MIN_USD: Number(process.env.WHALE_MIN_USD ?? 50000),
  MODEL_API_URL: process.env.MODEL_API_URL ?? '', // External ONNX/Kronos inference endpoint
  MODEL_API_KEY: process.env.MODEL_API_KEY ?? '',
  EXCHANGE_API_KEY: process.env.EXCHANGE_API_KEY ?? '',
  EXCHANGE_API_SECRET: process.env.EXCHANGE_API_SECRET ?? '',
  DEX_PRIVATE_KEY: process.env.DEX_PRIVATE_KEY ?? '',
}

export function isAdmin(chatId: string | number): boolean {
  return env.ADMIN_CHAT_IDS.includes(String(chatId))
}