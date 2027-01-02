# Beast Trader

A crypto trading assistant that opens inside Telegram. It watches the big money, reads
trading tips, and tests its own strategies on practice money before any real order.

It starts in practice mode. No strategy here is known to make money: read
[docs/research.md](docs/research.md) before changing that.

## What it does

- **Discover**: coins that are moving, coins you follow, and large trades and wallet
  movements from exchanges and blockchains.
- **AI**: strategies that trade on paper, learn from the results and replace themselves only with
  something better, two kinds of arbitrage, and new strategies it writes itself, with ideas from people's own AI models if they connect one. It also turns tips from Telegram channels into orders.
- **Trades**: what is open and what is finished, in practice and with real money.
- **Account**: all balances in one total, exchange keys, price gaps between exchanges, and the Beast
  wallet: one tap to create, step-by-step funding, limits and help.

## How it is built

| Part | Folder | Runs on |
|---|---|---|
| Web app, opened from the bot | `frontend/` (React, Vite) | Vercel |
| Backend and Telegram bot | `backend/` (Node.js, Express) | Vercel |
| Database and scheduler | `supabase/` | Supabase |

## Run it on your computer

Needs Node.js 22 or later.

```
npm install
npm run build                  # installs both parts and builds the web app
cp .env.example backend/.env   # every setting is explained inside
npm run dev                    # starts both
```

Without Supabase settings, data is kept in a local file. Leave `LIVE_TRADING_ENABLED`
and `LIVE_ARBITRAGE_ENABLED` unset: real money is opened in the admin area.

```
npm test        # backend tests
npm run lint
```

## Documents

| | |
|---|---|
| [docs/deploy.md](docs/deploy.md) | Put it online, step by step |
| [docs/how-it-works.md](docs/how-it-works.md) | Where data comes from, how trades are decided, how the AI learns, safety, design |
| [docs/research.md](docs/research.md) | What was tested and what it showed |
| [todo.md](todo.md) | What is left |
