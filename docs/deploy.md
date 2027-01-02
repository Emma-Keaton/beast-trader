# Deploy on Supabase and Vercel

One backend (`backend/`), one web app (`frontend/`), one database. Everything
here fits the free plans.

The app starts in practice mode. You open real money later in the admin area, so leave
`LIVE_TRADING_ENABLED` and `LIVE_ARBITRAGE_ENABLED` unset.

**Shortcut:** once the Supabase project (with `schema.sql` run) and the two Vercel projects exist,
`npm run cloud:connect` in `backend/` does the secret parts of steps 2, 4 and 5: it copies the
Supabase keys to Vercel, makes the other secrets, starts the scheduler and deploys. It asks for the
bot token and never shows a secret.

## 1. Database

1. Create a project at supabase.com. Choose Ireland (eu-west-1): the backend runs beside it in Dublin.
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

### Weekly training

This trains the strategies on every coin, for free, on GitHub. In the repository, open
**Settings > Secrets and variables > Actions** (or run `npm run github:secrets` in `backend/`,
which does all of this with the sign-in `git push` uses) and add two secrets, with the values from step 1:
`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. Then open **Actions > Weekly training > Run
workflow**. After that it runs every Sunday.

The first run downloads seven years of prices and takes the longest. Each run's page shows the
results as a table. GitHub pauses scheduled runs in a public repository after 60 days without
a commit; press **Enable workflow** on the same page to resume.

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
| `ADMIN_CHAT_IDS` | your own Telegram user id, which `/id` in the bot tells you. It opens the admin area to you and nobody else |
| `WEB_APP_URL` | only if the Mini App is not the first address in `CORS_ORIGINS` |
| `PUBLIC_URL` | only if setup below reports it missing: the backend's address |

3. After step 4, run this once in the Supabase SQL editor:

        select beast_private.run_job('telegram-setup');

   It connects the bot to the backend, lists its commands, and adds the **Open app**
   button. To see the result (`"ok":true`, or which setting is missing):

        select left(content::text, 300) from net._http_response order by id desc limit 1;

4. Open the bot and press **Start**. Telegram does not let that button open an app by
   itself, so the bot answers with one that does.
5. To skip the chat, open BotFather, choose the bot, then Bot Settings, Configure Mini
   App, and enter the web app's address. After that `t.me/YourBot?startapp` opens the app
   directly, and so does the button on the bot's profile. Step 3 then reports `"main_app":true`.
6. Send `/id`, put the number in `ADMIN_CHAT_IDS`, redeploy the backend and run step 3
   again. `/admin` then opens the admin page, and only your chat lists the command.

Run step 3 again if either address changes. To also get a direct link such as
`t.me/YourBot/app`, use `/newapp` in BotFather with the web app's address.

## 6. Beast wallets

Optional. Without it, on-chain coins stay practice only and exchanges work as before.
It covers Solana, Ethereum, Base, BNB Chain, Arbitrum, Polygon and Avalanche.

Each user gets a wallet of their own, made by Privy and owned by them. The backend may
only swap in it, and bring in USDC from a wallet the user linked. Privy's free plan has monthly user and signature limits; check them
on privy.io before inviting many people.

1. Create an account and an app at dashboard.privy.io.
2. Under login methods, switch on **Telegram** and **Email**, and switch the others off. Email is
   only the backup way in. Privy sends the codes itself, so no SMTP is needed. Under
   multi-factor authentication, switch on **authenticator app**: people can add it as an extra
   lock on withdrawals. Telegram asks for a client
   id and secret: get them in @BotFather, in the bot's web login settings, and add
   `https://auth.privy.io/api/v1/oauth/callback` as an allowed address there. Also switch
   on seamless authentication, so people inside Telegram are signed in without a prompt.
3. Under allowed domains, add the web app's address, `https://web.telegram.org` and
   `http://web.telegram.org`.
4. On your own computer, in `backend/`:

        npm run privy:setup

   It asks for the app id and secret from Privy's settings page, creates the server's key
   and the key that owns everyone's wallet rules, and keeps both in files that git ignores.
5. The same command saves the five settings on Vercel and deploys again. It needs
   `vercel login`. If it stops halfway, run it again.
6. Move the key in `backend/privy-owner-secrets.txt` to a password manager and delete
   the file. It is the only key that can change the rules. Never put it on Vercel.
7. If the database was set up earlier, run `supabase/schema.sql` and `supabase/cron.sql`
   again. The second adds the job that sells at stop losses and targets.

Then, in the app:

8. Open **Account > Admin > Fees** and press **Create the fee wallet**. Send it about $10 each of
   SOL on Solana, ETH on Base and BNB on BNB Chain, to the addresses shown there. It pays each
   person's first network fee, once per network, after $50 has arrived ($200 on Ethereum). It can
   only send small first-fee amounts, up to a daily limit and $20 a month.
9. Open **Account > Beast wallet** and go through it yourself: create it, add the backup email,
   add money, and withdraw a little again. Then sign out, and check that the backup email
   alone gets you back in. Do all this before anybody else puts money in.
10. Under **Admin > Users**, press **Allow real money** for each tester, up to 20. Everybody else
    stays on practice money.

Optional settings: `JUPITER_API_KEY` for higher Solana limits, and your own network
connections such as `SOLANA_RPC_URL` and `BASE_RPC_URL`. The free public ones are used
otherwise. Set `SOLANA_RPC_URL` before real trading: the public Solana connections
sometimes refuse requests. Helius and similar services have free plans.

Real orders also need **Real-money trading** switched on under Admin > Status, and each user must pass the checks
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
| signals | 1 min | reads followed channels, interprets, trades if allowed |
| flow | 1 min | large trades on Binance, OKX, Coinbase and Gate.io, futures bets, volume bursts, whale transfers |
| poll | 2 min | what the AI thinks of each coin people follow |
| positions | 1 min | sells at the stop loss, target or time limit: practice, Beast wallet and exchange |
| wallets | 2 min | sees money arrive, pays first fees, swaps USDT to USDC and a little USDC for fees, sends reminders |
| arbitrage | 2 min | compares exchanges and futures fees. Real money only when the admin opens it |
| dex | 10 min | trending pools on seven chains |
| autoexec | 10 min | looks for strategy trades, then copies them to each user |
| improve | 6 h | learns from finished trades, updates how much each source counts, tries out new versions |
| daily | 08:00 UTC | sends each Telegram user their last 24 hours, if they traded |
| prune | daily | keeps the database inside 500 MB |
| Weekly training (GitHub) | Sunday 03:23 UTC | retrains every strategy on every coin, puts new versions on trial, and writes new strategies |

Messages in groups the bot belongs to arrive by webhook, so they are read at once
instead of on the one-minute schedule.

How the AI learns from all this is in [how-it-works.md](how-it-works.md).

## Before real money

- [ ] `/api/health` still shows the same record after a redeploy, so nothing is lost.
- [ ] At least one strategy is marked Proven, from practice trades and not only past prices.
- [ ] Exchange keys: spot trading only, **withdrawals off**, and limited to known servers if
      the exchange allows it. Vercel's servers have no fixed address on the free plan.
- [ ] The first order limit under **Account > Trading rules** is an amount you can lose.
- [ ] `/kill on` and `/kill off` in the bot, or the same buttons under Account, Admin, stop and resume trading.
- [ ] The law where your users live allows this. Trading other people's money for them can need a
      licence, in Nigeria too. Ask a lawyer before anybody but you uses real money.
- [ ] The fee wallet holds money, and the backup email was tested.
- [ ] Only then switch on **Real-money trading** under Admin > Status. No redeploy is needed.
- [ ] Arbitrage with real money has its own switch below it. Leave it closed until
      "Price gaps between exchanges" is Proven and you have tried it yourself with a small amount.

Any key that was ever pasted in a chat, a screenshot or a commit must be replaced first.

## If something is wrong

| What you see | Cause |
|---|---|
| `The server is not configured yet` | Settings from step 2 are missing. `missing` is how many; the Vercel log names them |
| `The server could not start` | `type` and `at` name the file or package that failed |
| `No Output Directory named "public" found` | An older version of the code. Deploy the latest commit. For the backend, set **Root Directory** to `backend` (Settings > Build and Deployment); an empty one works too. The web app always needs `frontend` |
| The app loads but every request fails | `VITE_API_URL` is missing on the web app, or its address is not in `CORS_ORIGINS` |
| The backend refuses to start or to answer | A required variable is missing. Its log names it |
| `"storage"` is not `supabase` | One of the two `SUPABASE_` values is missing or cut short |
| `column ... does not exist` | Run `supabase/schema.sql` again |
| Nothing updates by itself | The scheduler: check step 4, and that `CRON_SECRET` is the same in both places |
| Saved exchange keys stopped working | `JWT_SECRET` was changed. Enter the keys again |
| A deployment named `telegram-bot` or `vercel-worker` | Projects from an earlier design. Delete them in Vercel; the backend does their work |

## Other ways to run it

**Render instead of Vercel** for the backend: `render.yaml` sets it up. The free plan sleeps
after 15 minutes without visitors; the scheduler in step 4 keeps it awake.

**Kronos forecasts**, optional: deploy the separate `modal-kronos` project and set
`KRONOS_SERVICE_URL` and `KRONOS_API_KEY`. If it fails or takes over 15 seconds, the built-in
models answer instead.
