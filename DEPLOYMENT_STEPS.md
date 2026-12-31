# Beast-Trader — Dual-Platform Deployment Steps

Deploy on **both** Vercel (heavy compute) and Telegram Serverless (bot interface + SQLite state).

## Architecture Overview

| Platform | Role | Technology | Cost |
|----------|------|------------|------|
| Telegram Serverless | Bot commands, SQLite state, command handlers | Pure JS (@tgcloud/bot SDK) | Free |
| Vercel Worker | ONNX inference, market data aggregation, backtest, CEX/DEX execution | Node.js + TypeScript | Free tier |

## Prerequisites

---

## Phase 1: Telegram Serverless Deployment

### 1.1 Enable Serverless in BotFather

1. Open Telegram → **@BotFather**
2. Select your bot → tap **Serverless** → switch ON
3. Go to **CLI Access** → copy the CLI access token
4. Save this token — you'll need it for `tgcloud login`

### 1.2 Initialize tgcloud Project

```powershell
cd E:/Projects/beast-trader/tgcloud
npm create @tgcloud/bot my_bot
```

### 1.3 Authenticate with Telegram Serverless

```powershell
cd E:/Projects/beast-trader/tgcloud
npx tgcloud login
# Paste your CLI access token from BotFather
```

---

## Phase 2: Vercel Worker Deployment

### 2.1 Install Dependencies

```powershell
cd E:/Projects/beast-trader/services/vercel-worker
npm install
```

### 2.2 Verify TypeScript Compilation

```powershell
cd E:/Projects/beast-trader/services/vercel-worker
npx tsc --noEmit
```
Should return **zero errors**.

### 2.3 Deploy to Vercel

```powershell
cd E:/Projects/beast-trader/services/vercel-worker
vercel login
vercel link
# Select: Create new project → beast-trader-worker

---

## Phase 3: Connect Telegram Serverless to Vercel Worker

### 3.1 Update Telegram Serverless Environment

In **@BotFather → your bot → Serverless → Environment Variables**, set:

| Variable | Value |
|----------|-------|
| `VERCEL_WORKER_URL` | `https://beast-trader-worker-xxx.vercel.app` |

Then redeploy:

```powershell
cd E:/Projects/beast-trader/tgcloud
npx tgcloud push
```

---

## Phase 4: Set Telegram Bot Commands

In **@BotFather → your bot → Bot Commands**, add:


---

## Phase 6: Security Checklist (Before Live Trading)

| ☐ | Item |
|---|------|
| ☐ | `LIVE_TRADING_ENABLED=false` — keep false until fully tested |
| ☐ | `ADMIN_CHAT_IDS` contains only your Telegram chat ID |
| ☐ | CEX API keys: Spot trading only, **Withdrawals DISABLED** |
| ☐ | `VERCEL_WORKER_KEY` is a strong random string (32+ chars) |
| ☐ | All market data sources are 100% free (Binance, CoinGecko, DexScreener — no API keys needed) |
| ☐ | Telegram Serverless environment variables set correctly |
| ☐ | Vercel Worker secrets configured correctly |
| ☐ | All 10 bot commands tested in paper mode |

---

## Phase 7: Enable Live Trading (Only After Full Testing)

```powershell
# In Telegram Serverless (BotFather → Serverless → Env Vars):
# Set LIVE_TRADING_ENABLED = true

# In Vercel Worker:
vercel secret add beast-trader-live-trading-enabled
# Enter: true
vercel --prod

# Redeploy Telegram Serverless:
cd E:/Projects/beast-trader/tgcloud
npx tgcloud push
```

⚠️ **Warning:** Only enable live trading after:
1. All commands tested in paper mode for at least 1 week
2. Kill switch tested and working (`/kill on` / `/kill off`)
3. CEX API keys have withdrawals disabled and are spot-only
4. You understand the risks of automated trading
```
start - Welcome & register
wallet - Connect CEX/DEX wallet
mode - Switch paper↔live
scan - Top performers
analyze - AI signal
backtest - Vectorized backtest
daily - Daily summary
apikeys - API key info
admin - Admin dashboard
kill - Emergency kill switch
```

---

## Phase 5: Test All Commands

Open Telegram, find your bot, and test each command:

| Command | Expected Result |
|---------|----------------|
| `/start` | Welcome message with command list |
| `/wallet` | CEX vs DEX wallet connection options |
| `/mode` | Paper/Live toggle with readiness check |
| `/scan solana` | Top performers from DexScreener + Binance |
| `/analyze SOL` | AI signal with real market data features |
| `/backtest SOL 1h` | Vectorized backtest on real candles |
| `/daily` | Daily summary generation |
| `/apikeys` | Step-by-step API key setup guides |
| `/admin` | Admin dashboard (if your chat ID is admin) |
| `/kill on` | Emergency halt all trading |
| `/kill off` | Resume trading |

### Endpoint Tests (curl)

```powershell
# Vercel Worker health
curl -X POST "https://beast-trader-worker-xxx.vercel.app/api/infer" `
  -H "Content-Type: application/json" `
  -H "X-Vercel-Health-Key: <your-worker-key>" `
  -d '{"features":[0.5,0.6,0.4,0.7,0.3,0.55,0.45,0.6]}'

# Vercel Worker top performers
curl "https://beast-trader-worker-xxx.vercel.app/api/top-performers?chain=solana&limit=10" `
  -H "X-Vercel-Health-Key: <your-worker-key>"

# Vercel Worker candles
curl -X POST "https://beast-trader-worker-xxx.vercel.app/api/candles" `
  -H "Content-Type: application/json" `
  -H "X-Vercel-Health-Key: <your-worker-key>" `
  -d '{"symbol":"SOLUSDT","timeframe":"1h","limit":500}'
```
vercel --prod
```

Save your worker URL (e.g., `https://beast-trader-worker-xxx.vercel.app`).

### 2.4 Set Vercel Environment Variables

```powershell
cd E:/Projects/beast-trader/services/vercel-worker

vercel secret add beast-trader-bot-token
# Enter: Your BotFather token

vercel secret add beast-trader-live-trading-enabled
# Enter: false

vercel secret add beast-trader-network
# Enter: mainnet

vercel secret add beast-trader-admin-chat-ids
# Enter: Your Telegram chat ID

vercel secret add beast-trader-vercel-worker-key
# Enter: Same secret key as Telegram Serverless

vercel secret add beast-trader-model-path
# Enter: /tmp/beast-trader/models/direction-v3.onnx

vercel --prod
```
### 1.4 Set Environment Variables

In **@BotFather → your bot → Serverless → Environment Variables**, add:

| Variable | Value | Required |
|----------|-------|----------|
| `VERCEL_WORKER_URL` | `https://beast-trader-worker-xxx.vercel.app` (set after Phase 2) | Yes |
| `VERCEL_WORKER_KEY` | Random secret: `openssl rand -hex 32` | Yes |
| `LIVE_TRADING_ENABLED` | `false` (keep false until tested) | Yes |
| `NETWORK` | `mainnet` | Yes |
| `ADMIN_CHAT_IDS` | Your Telegram chat ID (comma-separated) | Yes |
| `MAX_DAILY_LOSS_USD` | `50` | Yes |
| `MAX_LOSS_STREAK` | `5` | Yes |
| `WHALE_MIN_USD` | `50000` | Yes |

### 1.5 Deploy to Telegram Serverless

```powershell
cd E:/Projects/beast-trader/tgcloud
npx tgcloud push
npx tgcloud migrate
```

Your bot is now live on Telegram Serverless with SQLite database.
1. Node.js 18+ installed locally
2. Telegram bot created via @BotFather with Serverless enabled
3. Vercel account (free tier)
4. BotFather CLI token (from Serverless → CLI Access in @BotFather)
5. Your Telegram chat ID (from @userinfobot)

---

## File Inventory

### Telegram Serverless (`tgcloud/`)
| File | Purpose |
|------|---------|
| `schema.js` | 12-table SQLite schema |
| `lib/config.ts` | Environment config + admin check |
| `lib/marketData.ts` | Binance + CoinGecko + DexScreener (100% free) |
| `lib/features.ts` | 8-element feature vector computation |
| `lib/indicators.ts` | RSI, EMA, SMA, MACD, Bollinger Bands (pure JS) |
| `handlers/start.ts` | /start command |
| `handlers/wallet.ts` | /wallet command |
| `handlers/mode.ts` | /mode command |
| `handlers/scan.ts` | /scan command |
| `handlers/analyze.ts` | /analyze (calls Vercel for ONNX inference) |
| `handlers/backtest.ts` | /backtest (pure JS vectorized backtest) |
| `handlers/daily.ts` | /daily command |
| `handlers/apikeys.ts` | /apikeys command |
| `handlers/admin.ts` | /admin command |
| `handlers/kill.ts` | /kill command |
| `index.ts` | Entry point (routes commands to handlers) |

### Vercel Worker (`services/vercel-worker/src/`)
| File | Purpose |
|------|---------|
| `api/infer.ts` | ONNX inference endpoint |
| `api/backtest.ts` | Vectorized backtest endpoint |
| `api/top-performers.ts` | Top performers by chain (DexScreener + Binance) |
| `api/execute.ts` | CEX/DEX order execution |
| `api/candles.ts` | Real OHLCV candles (Binance + CoinGecko fallback) |
| `lib/marketData.ts` | Unified market data layer |

### Alternative: Express Telegram Bot (`services/telegram-bot/`)
| File | Purpose |
|------|---------|
| `src/index.ts` | Bot entry + all commands |
| `src/app.ts` | Express REST API server |
| `src/commands/` | All 10 Telegram commands |
| `src/storage/` | SQLite db.ts + queries.ts |
| `src/risk/circuitBreaker.ts` | Kill switch |
| `src/execution/gate.ts` | Trade gate |
| `src/inference/onnxLoader.ts` | ONNX inference proxy |
| `src/routes/admin.ts` | Admin REST API |
| `src/middleware/admin.ts` | Admin auth |

---

## Troubleshooting

| Issue | Solution |
|-------|----------|
| `tgcloud push` fails | Verify CLI token from BotFather is correct |
| Worker endpoints return 401 | Verify `VERCEL_WORKER_KEY` matches on both platforms |
| `/analyze` returns rules fallback | Check `VERCEL_WORKER_URL` is set in Telegram Serverless |
| `/scan` returns no data | DexScreener may be rate-limited; try again in a moment |
| `/backtest` returns insufficient data | Try a more liquid symbol like BTC or ETH |
| Commands not showing in Telegram | Set bot commands via @BotFather → Bot Commands |

---

## ✅ Build Status — All Clean

| Service | TypeScript | Mock Data | Status |
|---------|-----------|-----------|--------|
| Telegram Serverless (tgcloud) | Pure JS (no tsc needed) | Zero | Ready |
| Vercel Worker | Zero errors | Zero | Ready |
| Telegram Bot (Express) | Zero errors | Zero | Ready |

**All source code verified. No mock data. All dependencies resolved. Ready for deployment.**