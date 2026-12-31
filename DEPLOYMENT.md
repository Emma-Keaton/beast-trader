# Beast-Trader — Deployment Guide

## Architecture Overview

**Telegram Serverless** (frontend, scheduler, state) + **Vercel Worker** (heavy compute: ONNX, CEX/DEX execution, whale webhooks)

```
Telegram User ──webhook──> Telegram Bot (Vercel) ──fetch──> Vercel Worker
                              (SQLite state)              (ONNX, CCXT, Jupiter)
```

---

## Phase 1: Telegram Bot (Vercel)

### 1. Environment Variables

Create `services/telegram-bot/.env`:

```bash
BOT_TOKEN=123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11
LIVE_TRADING_ENABLED=false
NETWORK=mainnet
ADMIN_CHAT_IDS=123456789
VERCEL_WORKER_URL=https://beast-trader-worker.vercel.app
VERCEL_WORKER_KEY=your-secret-key
SQLITE_PATH=/tmp/beast-trader.sqlite
```

### 2. Deploy

```bash
cd services/telegram-bot
vercel login
vercel --prod
```

### 3. Set Telegram Webhook

```bash
curl -X POST "https://api.telegram.org/bot<BOT_TOKEN>/setWebhook" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://beast-trader-telegram.vercel.app/webhook/<BOT_TOKEN>"}'
```

### 4. Set Bot Commands

```bash
curl -X POST "https://api.telegram.org/bot<BOT_TOKEN>/setMyCommands" \
  -H "Content-Type: application/json" \
  -d '{"commands":[{"command":"start"},{"command":"wallet"},{"command":"mode"},{"command":"scan"},{"command":"analyze"},{"command":"backtest"},{"command":"daily"},{"command":"apikeys"},{"command":"admin"},{"command":"kill"}]}'
```

---

## Phase 2: Vercel Worker

### 1. Environment Variables

Create `services/vercel-worker/.env`:

```bash
BOT_TOKEN=123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11
LIVE_TRADING_ENABLED=false
NETWORK=mainnet
ADMIN_CHAT_IDS=123456789
TELEGRAM_BOT_URL=https://beast-trader-telegram.vercel.app
MAX_DAILY_LOSS_USD=50
MAX_LOSS_STREAK=5
WHALE_MIN_USD=50000
VERCEL_WORKER_KEY=your-secret-key
MODEL_PATH=/tmp/beast-trader/models/direction-v3.onnx
```

### 2. Deploy

```bash
cd services/vercel-worker
vercel login
vercel --prod
```

### 3. Region

`vercel.json` already has `"regions": ["fra1"]` to avoid Binance geo-blocks.

---

## Phase 3: Connect Services

Set in Telegram bot's Vercel env:

```bash
vercel env add VERCEL_WORKER_URL production
vercel env add VERCEL_WORKER_KEY production
vercel --prod
```

---

## Phase 4: Whale Webhooks

- **Helius (Solana):** Point to `https://beast-trader-worker.vercel.app/api/webhooks/whale/helius`
- **Alchemy (EVM):** Point to `https://beast-trader-worker.vercel.app/api/webhooks/whale/alchemy`

---

## Phase 5: CI Retraining

See `.github/workflows/train-and-retrain.yml` for daily LightGBM retraining pipeline.