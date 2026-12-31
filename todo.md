# To do

## To go live in practice mode

- [ ] Replace the bot token, worker key and Turso token used by the earlier version
- [ ] Create or restore the Supabase project. The one in the local settings no longer exists
- [ ] Add `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `JWT_SECRET`, `CRON_SECRET` and `CORS_ORIGINS` to
      `beast-trader-backend` on Vercel. It is deployed and waits for them
- [ ] Follow [docs/deploy.md](docs/deploy.md), steps 1 to 5
- [ ] Delete the old `telegram-bot` and `vercel-worker` projects on Vercel
- [ ] See whether OKX, Coinbase and Binance answer from Vercel's servers (step 7)

## Before real money

- [ ] At least two weeks of practice trades, with a profit after costs
- [ ] One strategy marked Proven
- [ ] Trading wallets set up (step 6) and tested with a few dollars, including a withdrawal
- [ ] The "Before real money" list in docs/deploy.md

## Better training data

- [ ] Add the two GitHub secrets and run the weekly training once (docs/deploy.md, step 4)
- [ ] A history of buying pressure. Binance's archive has it, but the live prices the app
      reads do not, so the AI could learn from it and then never see it
- [ ] Buy more than the 18 coins? "Buy the dip" made +0.84% a trade on all coins, but found
      only 24 trades on the 18 in 20 months

## Later

- [ ] An error alert service. Failures are only in the Vercel logs today
- [ ] A licence file
- [ ] Privy's wallet code brings in packages with 10 known security warnings. The offered fix
      is an older, incompatible version, so wait for an update
