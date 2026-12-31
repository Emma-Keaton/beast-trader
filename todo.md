# Beast-Trader Development Checklist

## Safety infrastructure ✅ Complete
- [x] Supabase-backed model registry (survives Vercel spin-down)
- [x] paper_calls + model_registry in the schema, with migrations
- [x] Orders as a second training source (features, exit, pnl_pct, settled_at)
- [x] Order settling wired into the poller (settleOrders)
- [x] paper_calls readable across all devices for the shared model
- [x] Global + per-chat circuit breaker (drawdown, loss streak, stale data)
- [x] Trade gate: one chokepoint for every order path
- [x] Auto-executor routed through the gate
- [x] Per-chain risk profiles with liquidity floors and confidence bars
- [x] Live-readiness checklist gating the mode switch
- [x] CCXT exchange layer, lazy-loaded, sandbox-by-default, no withdrawal path
- [x] Forecast ensemble (Holt-Winters + drift null model + mean reversion)
- [x] Model scoreboard ranking every model on identical outcomes
- [x] 3-day evidence-age floor on promotion
- [x] Basket P&L fix (cross-sectional compounding)

## Validation - outstanding
- [ ] Ensemble shows positive edge (currently 49.5%, confidence anti-correlated)
- [ ] Verify edge is not an artifact of the noiseMult filter
- [ ] A model passes the promotion gate
- [ ] Two weeks of paper trading with positive expectancy after fees

## Deploy — Vercel + Telegram ✅ Code Complete / ⏳ Deployment Pending
- [x] Deploy runbook with per-step verification (DEPLOYMENT.md + VERIFY_DEPLOYMENT.md)
- [x] Telegram Bot service code complete (20 source files, all 10 commands + signal pipeline)
- [x] Vercel Worker service code complete (5 API endpoints: infer, backtest, top-performers, execute, candles)
- [x] Market data library (CEX via CCXT + DEX via DexScreener + CoinGecko fallback)
- [x] Shared TypeScript types (services/shared/src/types.ts)
- [x] Supabase schema (16 tables, chat_id-scoped, RLS enabled)
- [x] CI retraining pipeline (.github/workflows/train-and-retrain.yml)
- [x] TypeScript compiles clean (tsc --noEmit zero errors on both services)
- [x] Zero mock data in source code
- [ ] npm install Telegram Bot dependencies
- [ ] npm install Vercel Worker dependencies
- [ ] Deploy Telegram Bot to Vercel
- [ ] Deploy Vercel Worker to Vercel
- [ ] Set environment variables on both services
- [ ] Set Telegram webhook
- [ ] Set Telegram bot commands
- [ ] Test all 10 commands in Telegram (paper mode)
- [ ] Set LIVE_TRADING_ENABLED=true only after full testing

## Security checklist before any live key
- [ ] API keys created with withdrawals DISABLED
- [ ] Keys IP-restricted to Vercel egress (optional)
- [ ] Spot only, no leverage
- [ ] MAX_ORDER_USD left trivial for the first live run
- [ ] Secrets confirmed absent from git history
- [ ] VERCEL_WORKER_KEY is strong random string (32+ chars)
- [ ] ADMIN_CHAT_IDS contains only your Telegram chat ID
- [ ] LIVE_TRADING_ENABLED=false until fully tested

