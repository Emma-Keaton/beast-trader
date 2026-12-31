# How it works

## Where the data comes from

| Source | Gives | Key |
|---|---|---|
| Binance, OKX, Coinbase, Gate.io | Large trades, prices | none |
| Binance futures, Hyperliquid and others | How many people bet on a rise or fall | none |
| DexScreener, GeckoTerminal | On-chain coins: price, money in the pool, buyers and sellers | none |
| CoinGecko | How much of the market is rising | free, optional |
| CoinMarketCap | A second list of trending coins | free, optional |
| Ethereum, Solana (Helius) | Large wallet transfers | Helius: free, optional |
| alternative.me | Market mood (fear and greed) | none |

- A source that fails is skipped and the rest carry on. **Discover > Big money** shows the
  state of each one.
- When the sources needed to judge a coin are down, nothing is bought.
- Coins are identified by network and address, never by name alone: many coins share a name.
- Coins with little money in the pool are left out before ranking. A rise of 400% on $400 of
  trading means nothing.
- CoinMarketCap's free plan has 10,000 credits a month. The app uses about 1,440 and stops at
  80%, then uses the version without a key. `/api/health` shows the count.

## From a tip to an order

1. Messages arrive from followed channels, feeds and the bot.
2. Each is turned into the same shape: coin, buy or sell, entry, stop loss, targets. Clear
   tips are read by rules. Ordinary sentences go to a language model, if one is set up.
3. The price is checked against the market. A tip that is far off, old or unclear is not traded.
4. What the big traders are doing is added. If they are mostly doing the opposite, the trade is skipped.
5. The result is stored ready to use, so placing the order needs no further thinking.

## The strategies

| Strategy | Buys when |
|---|---|
| Ride the trend | a price starts climbing steadily |
| New highs | a price passes its recent high with more trading than usual |
| Buy the dip | a healthy coin drops sharply |
| Follow big money | unusually heavy buying pushes a coin up |
| Rising on-chain coins | many people buy a newer coin at once, and it can be sold again |

Every trade has a stop loss, a target and a time limit. Results include costs: 0.3% for a
round trip on an exchange, 1.5% on-chain.

## How the AI learns

The `improve` job runs every six hours. Nobody has to start it.

1. Each strategy is tested on about 500 days of 4-hour prices for 18 coins. The last quarter
   is never used for training before it is scored. On-chain coins have no such history, so
   that strategy is judged on practice trades only.
2. It then trades on paper. Every trade stores what the AI saw and what each source said.
3. After at least 7 days and 10 new results, or 21 days, a new version is trained on past
   prices plus those trades. Practice trades count three times.
4. The new version trades on paper beside the old one. It takes over only after at least 20
   trades, with a profit, and a better average over the same period. It is dropped
   after 45 days, or after 40 trades without a profit.
5. Sources that were right count for more, and wrong ones for less, once 30 cases exist.

A strategy is marked **Proven** after 30 trades (60 without price history) over 14 days, with
profits at least 1.1 times losses, a worst fall under 25%, and 90% certainty that the average
trade makes money.

To train a model with your own tools, in `backend/`:

    npm run model:export -- dip rows.csv
    npm run model:import -- dip model.onnx

An imported model has to win the same trial.

### What is kept

| Table | Holds | For |
|---|---|---|
| `lab_trades` | every strategy trade: what the AI saw, the evidence, the result | 1 year |
| `strategy_versions` | every version of every strategy | always |
| `dex_snapshots` | on-chain pools every 10 minutes, for future training | 90 days |
| `whale_flows` | large wallet transfers | 30 days |
| `raw_signals` | tips as they arrived | 30 days |
| `money_movements` | large trades | 7 days |
| `paper_calls`, `orders` | predictions, and trades that users made | always |

## Safety

**One gate.** Every real order, from the AI, a tip or a button, passes the same list of checks
in `services/gate.js`. Each check answers with a reason. Real money needs all of these:

1. `LIVE_TRADING_ENABLED=true` on the server.
2. The user switched to real money and confirmed it.
3. For the AI: a Proven strategy, and a profit from that user's own practice trades.
4. An order inside the user's limits: size, total, daily loss.
5. No stop in force, from `/kill` or from a run of losses.

Going back to practice is always allowed, with no conditions.

**Limits per network.** On-chain coins have stricter ones, because the money in a pool can
disappear before a stop loss works. An unknown amount in the pool counts as too little.

| Network | Money in the pool | Largest order | Stops after |
|---|---|---|---|
| Exchanges | not needed | $100 | 15% fall or 6 losses in a row |
| Solana | $100,000 | $25 | 25% or 4 |
| Avalanche | $120,000 | $20 | 25% or 4 |
| Base, Arbitrum, Polygon | $150,000 | $20 | 25% or 4 |
| BNB Chain | $200,000 | $20 | 25% or 4 |
| Ethereum | $500,000 | $25 | 25% or 4 |

**Money cannot be withdrawn by the app.** There is no code that withdraws from an exchange,
and keys should be made with withdrawals off. The trading wallet belongs to the user; the
server's key can only swap in it, a rule Privy enforces. The app never asks for a seed phrase.

**Keys** are encrypted with a key made from `JWT_SECRET`, never logged, and never sent back to
the browser. The database's `service_role` key passes every row rule, so it stays on the server.

## Signing in

Telegram signs people in. Outside Telegram a browser gets its own practice account.

## Design

- Dark. Page `#020617`, cards `#0F172A`, lines `#1E293B`.
- Teal `#14B8A6` is the brand and the buttons. Green `#22C55E` is up and red `#EF4444` is down,
  never the other way round and never teal. Gold `#F59E0B` marks followed coins, violet
  `#8B5CF6` marks the AI.
- Space Grotesk for titles, Inter for text, JetBrains Mono for numbers so columns line up.
- Cards have 16px corners, inputs 10px. Content is at most 1400px wide.
- On phones: five tabs at the bottom (Home, Discover, AI, Trades, Account), two columns of
  coins, no sideways scrolling. Nothing important depends on hovering.
- Plain words everywhere: say what happened and what to do next.
