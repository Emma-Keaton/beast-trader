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

Telegram has its own variables, in step 5. These are optional:

| Name | What it adds |
|---|---|
| `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` | Reads tips written in ordinary sentences. Clear tips are read without it. For Groq the address is `https://api.groq.com/openai/v1` |
| `COINGECKO_API_KEY` | A free Demo key (10,000 calls a month; the app uses at most about 4,500). Without it CoinGecko may refuse shared servers |
| `HELIUS_API_KEY` | Large Solana wallet movements |
| `CMC_API_KEY` | A second list of trending coins |

Binance, OKX, Coinbase, Gate.io and Hyperliquid market data needs no key. CoinGecko's
free plan asks for a visible credit, which the Big money page has, and does not include
a commercial licence. If you charge for the app, use a paid plan.

## 3. Web app on Vercel

Import the same repository a second time. **Root Directory** `frontend`, one
variable: `VITE_API_URL` = the backend's address, without a trailing slash. Then
put this app's address into the backend's `CORS_ORIGINS` and redeploy the backend.

## 4. Scheduler

In the Supabase SQL editor, once, with your own values:

    select vault.create_secret('https://YOUR-BACKEND.vercel.app', 'beast_backend_url');
    select vault.create_secret('YOUR CRON_SECRET', 'beast_cron_secret');

Then run `supabase/cron.sql`, and start the strategies straight away:

    select beast_private.run_job('improve');

It tests every strategy on past prices, which takes about a minute. Practice trading
then runs by itself.

**Upgrading?** Run `schema.sql` and `cron.sql` again before deploying the new code.

## 5. The Telegram bot and Mini App

People open the app from the bot, so this step is what launches it. The Mini App
is the web app from step 3; Telegram signs people in, so there is no password.

1. In BotFather, create a bot with `/newbot`, or use `/revoke` on an existing one
   to get a fresh token.
2. Add these to the **backend's** variables, then redeploy it:

| Name | Value |
|---|---|
| `BOT_TOKEN` | from BotFather |
| `TELEGRAM_WEBHOOK_SECRET` | 16+ random characters: letters, digits, `_` and `-` only |
| `ADMIN_CHAT_IDS` | your own Telegram user id. Admins can use `/kill` |
| `WEB_APP_URL` | only if the Mini App is not the first address in `CORS_ORIGINS` |
| `PUBLIC_URL` | only if setup below reports it missing: the backend's address |

3. After step 4, run this once in the Supabase SQL editor:

        select beast_private.run_job('telegram-setup');

   It connects the bot to the backend, lists its commands, and adds the **Open app**
   button. To see the result (`"ok":true`, or which setting is missing):

        select left(content::text, 300) from net._http_response order by id desc limit 1;

4. Open the bot and send `/start`.

Run step 3 again if either address changes. To also get a direct link such as
`t.me/YourBot/app`, use `/newapp` in BotFather with the web app's address.

## 6. Trading wallets for on-chain coins

Optional. Without it, on-chain coins stay practice only and exchanges work as before.
It covers Solana, Ethereum, Base, BNB Chain, Arbitrum, Polygon and Avalanche.

Each user gets a separate wallet, made by Privy and owned by them. The backend may
only swap in it. Privy's free plan has monthly user and signature limits; check them
on privy.io before inviting many people.

1. Create an account and an app at dashboard.privy.io.
2. Under login methods, switch on **Email** and **Telegram**. Telegram asks for the
   bot's name and token from step 5. Also switch on its seamless authentication, so
   people inside Telegram are signed in without a prompt.
3. Under allowed domains, add the web app's address, `https://web.telegram.org` and
   `http://web.telegram.org`.
4. On your own computer, in `backend/`, with the app id and secret from Privy's
   settings page set as `PRIVY_APP_ID` and `PRIVY_APP_SECRET`:

        npm run privy:setup

   It creates the server's key and the two swap-only rules, and writes two files
   that git ignores.
5. Copy the six lines of `backend/.env.privy` into the backend's variables on Vercel
   and redeploy.
6. Move the key in `backend/privy-owner-secrets.txt` to a password manager and delete
   the file. It is the only key that can change the rules. Never put it on Vercel.
7. If the database was set up earlier, run `supabase/schema.sql` and `supabase/cron.sql`
   again. The second adds the job that sells at stop losses and targets.

Then open **Account > Trading wallet** in the app: it walks through creating, funding and connecting.
Test with a few dollars on Solana or Base, including a withdrawal, before telling
anyone else about it.

Optional settings: `JUPITER_API_KEY` for higher Solana limits, and your own network
connections such as `SOLANA_RPC_URL` and `BASE_RPC_URL`. The free public ones are used
otherwise. Set `SOLANA_RPC_URL` before real trading: the public Solana connections
sometimes refuse requests. Helius and similar services have free plans.

Real orders also need `LIVE_TRADING_ENABLED=true`, and each user must pass the checks
under **Account > Trading rules**. The AI only uses real money for a strategy marked Proven,
and only for a user whose own practice trades made a profit.

## 7. Check it

- `https://YOUR-BACKEND.vercel.app/api/health` shows `"ok":true` and `"storage":"supabase"`.
- After a few minutes **Discover > Big money** lists movements. Under "Where this comes from",
  every source should have a green dot. An amber one is refusing this server, usually
  because of its country; the others carry on without it.
- **AI > Strategies** shows a result on past prices for each strategy.
- The bottom of `supabase/cron.sql` has queries that show scheduler results.

## What runs when

| Job | Every | Does |
|---|---|---|
| signals | 1 min | reads followed channels and feeds, interprets, trades if allowed |
| flow | 1 min | large trades on Binance, OKX, Coinbase and Gate.io, futures bets, volume bursts, whale transfers |
| poll | 2 min | what the AI thinks of each coin people follow |
| positions | 1 min | sells at the stop loss, target or time limit: practice, trading wallet and exchange |
| dex | 10 min | trending pools on seven chains |
| autoexec | 10 min | looks for strategy trades, then copies them to each user |
| improve | 6 h | learns from finished trades, updates how much each source counts, tries out new versions |
| daily | 08:00 UTC | sends each Telegram user their last 24 hours, if they traded |
| prune | daily | keeps the database inside 500 MB |

Messages in groups the bot belongs to arrive by webhook, so they are read at once
instead of on the one-minute schedule.

## How the AI learns

Nobody has to start any of this; the `improve` job does it every six hours.

1. Each strategy is tested on about 500 days of prices. The last quarter is never used for
   training before it is scored.
2. It then trades on paper. Every trade stores what the AI saw and what each market source said.
3. After at least 7 days and 10 new results (or 21 days), a new version is trained on past
   prices plus those trades. Practice trades count three times.
4. The new version trades on paper beside the old one. It takes over only after at least 20
   trades, with a profit, and a better average over the same period.
5. Sources that were right count for more, and wrong ones for less, once 30 cases exist.

To train a model with your own tools: `npm run model:export -- dip rows.csv`, then
`npm run model:import -- dip model.onnx`. An imported model has to win the same trial.
