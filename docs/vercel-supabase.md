# Deploy on Supabase and Vercel

One backend (`backend/`), one web app (`frontend/`), one database. Everything
here fits the free plans. This guide replaces the older deployment notes.

Start in practice mode. `LIVE_TRADING_ENABLED` stays unset until you decide
otherwise.

## 1. Database

1. Create a project at supabase.com. A Frankfurt region sits next to the backend.
2. SQL Editor: paste and run `supabase/schema.sql`. It is safe to run again, and
   it upgrades databases made with earlier versions.
3. Project Settings > API: copy the project URL and the `service_role` key. That
   key bypasses all row security. It belongs in the backend's settings only.

## 2. Backend on Vercel

Import the repository at vercel.com/new. Set **Root Directory** to `backend`,
**Framework** to Other, **Node.js** to 22 or later. Environment variables:

| Name | Value |
|---|---|
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | from step 1 |
| `JWT_SECRET` | 32+ random characters. Do not change it later: saved exchange keys are encrypted with it |
| `CRON_SECRET` | 16+ random characters |
| `CORS_ORIGINS` | the web app's address from step 3, e.g. `https://my-app.vercel.app` |
| `TRADING_MODE` | `paper` |

Generate a secret with:

    node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

Optional: `BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `ADMIN_CHAT_IDS`, `LLM_BASE_URL`,
`LLM_API_KEY`, `LLM_MODEL`, `HELIUS_API_KEY`, `CMC_API_KEY`. See `.env.example`.

## 3. Web app on Vercel

Import the same repository a second time. **Root Directory** `frontend`, one
variable: `VITE_API_URL` = the backend's address, without a trailing slash. Then
put this app's address into the backend's `CORS_ORIGINS` and redeploy the backend.

## 4. Scheduler

In the Supabase SQL editor, once, with your own values:

    select vault.create_secret('https://YOUR-BACKEND.vercel.app', 'beast_backend_url');
    select vault.create_secret('YOUR CRON_SECRET', 'beast_cron_secret');

Then run `supabase/cron.sql`.

## 5. Telegram (optional)

Point the bot at the backend. Use the same value as `TELEGRAM_WEBHOOK_SECRET`:

    curl "https://api.telegram.org/bot<BOT_TOKEN>/setWebhook" \
      -d url=https://YOUR-BACKEND.vercel.app/api/telegram/webhook \
      -d secret_token=YOUR_TELEGRAM_WEBHOOK_SECRET

To open the web app inside Telegram, set its address as the bot's menu button in
BotFather. Sign-in is automatic.

## 6. Check it

- `https://YOUR-BACKEND.vercel.app/api/health` shows `"ok":true` and `"storage":"supabase"`.
- After two minutes the Radar page lists movements.
- The bottom of `supabase/cron.sql` has queries that show scheduler results.

## What runs when

| Job | Every | Does |
|---|---|---|
| signals | 1 min | reads followed channels and feeds, interprets, trades if allowed |
| flow | 1 min | large exchange trades, volume bursts, whale transfers |
| poll | 2 min | predictions and settling practice trades |
| dex | 10 min | trending pools on five chains |
| autoexec | 10 min | the model's own sweep |
| improve | 6 h | compares and retrains models |
| prune | daily | keeps the database inside 500 MB |

Messages in groups the bot belongs to arrive by webhook, so they are read at once
instead of on the one-minute schedule.
