# To do

## To go live in practice mode

- [ ] Replace the bot token, worker key and Turso token used by the earlier version
- [ ] Follow [docs/deploy.md](docs/deploy.md), steps 1 to 5
- [ ] Delete the old `telegram-bot` and `vercel-worker` projects on Vercel
- [ ] See whether OKX, Coinbase and Binance answer from Vercel's servers (step 7)

## Before real money

- [ ] At least two weeks of practice trades, with a profit after costs
- [ ] One strategy marked Proven
- [ ] Trading wallets set up (step 6) and tested with a few dollars, including a withdrawal
- [ ] The "Before real money" list in docs/deploy.md

## Better training data

- [ ] Keep a longer price history outside the database, with past futures bets and buying
      pressure, so the AI's money inputs can be tested on the past
- [ ] Use the stored on-chain readings (`dex_snapshots`) to test the on-chain strategy
- [ ] Record what happened after refused trades and tips, so refusals can be judged too
- [ ] Replace the nightly `train-and-retrain` workflow. It hides its errors, and the
      `improve` job already does its work

## Later

- [ ] An error alert service. Failures are only in the Vercel logs today
- [ ] A licence file
- [ ] Privy's wallet code brings in packages with 10 known security warnings. The offered fix
      is an older, incompatible version, so wait for an update
