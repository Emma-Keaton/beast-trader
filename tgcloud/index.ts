import startHandler from './handlers/start.js'
import walletHandler from './handlers/wallet.js'
import modeHandler from './handlers/mode.js'
import scanHandler from './handlers/scan.js'
import analyzeHandler from './handlers/analyze.js'
import backtestHandler from './handlers/backtest.js'
import dailyHandler from './handlers/daily.js'
import apikeysHandler from './handlers/apikeys.js'
import adminHandler from './handlers/admin.js'
import killHandler from './handlers/kill.js'

export default async function handler(update: any) {
  const message = update.message
  if (!message) return

  const text = message.text ?? ''

  if (text.startsWith('/start')) return startHandler(update)
  if (text.startsWith('/wallet')) return walletHandler(update)
  if (text.startsWith('/mode')) return modeHandler(update)
  if (text.startsWith('/scan')) return scanHandler(update)
  if (text.startsWith('/analyze')) return analyzeHandler(update)
  if (text.startsWith('/backtest')) return backtestHandler(update)
  if (text.startsWith('/daily')) return dailyHandler(update)
  if (text.startsWith('/apikeys')) return apikeysHandler(update)
  if (text.startsWith('/admin')) return adminHandler(update)
  if (text.startsWith('/kill')) return killHandler(update)
}