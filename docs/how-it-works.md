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

1. Messages arrive from followed channels and the bot.
2. Each is turned into the same shape: coin, buy or sell, entry, stop loss, targets. Clear
   tips are read by rules. Ordinary sentences go to a language model, if one is set up.
   Posts celebrating an old call ("Target 1 hit!") are recognised and never traded.
3. The price is checked against the market. A tip that is far off, old or unclear is not traded.
4. What the big traders are doing is added. If they are mostly doing the opposite, the trade is skipped.
   So is a tip for a coin that is hardly traded.
5. The result is stored ready to use, so placing the order needs no further thinking.

### Which sources to trust

- `services/signals/verify.js` replays a year of a channel's posts: buy at the first hourly
  price after each post, out at its stop, first target or after three days, less costs.
- A source **passes** with at least 30 calls on 20 days, a profit in both the first eight
  months and the last four, and 90% certainty. Only then is it added for new users.
- **None passes today** ([results](research.md)), so new users start with an empty list and
  see the checked sources with their results. One that lost money starts with little trust.
- The weekly training checks all of them again, and any public channel a user added.
- Each user can add, rename, change, pause and remove sources. For each one they can choose
  whether it trades by itself and how much it may spend.
- **Only public Telegram channels** can be followed, and the app checks that it can read one before
  adding it. X has no free way to read posts, StockTwits refuses automated readers, and no news
  source made money, so none of them is offered.
- A memecoin call such as "i just aped $COIN" counts when it carries the coin's contract address,
  and is priced by that address. Free history for those goes back six months.

## The strategies

| Strategy | Buys when |
|---|---|
| Ride the trend | a price starts climbing steadily |
| New highs | a price passes its recent high with more trading than usual |
| Buy the dip | a healthy coin drops sharply |
| Follow big money | unusually heavy buying pushes a coin up |
| AI entry points | its model likes this moment better than 90% of all moments it learned from |
| Rising on-chain coins | many people buy a newer coin at once, and it can be sold again |
| On-chain entry points | the same, for every coin it reads on seven chains |
| Price gaps between exchanges | a coin costs more on one exchange than on another, after fees |
| Collect futures fees | futures buyers pay enough to hold the coin and the opposite bet |
| Written by the AI | its own rule says so, see below |

Every trade has a stop loss, a target and a time limit. Results include costs: 0.3% for a
round trip on an exchange, 1.5% on-chain.

### Entry points

Two strategies have no pattern of their own. They score every coin they watch and buy only the
favourites, three at most in one go. So they learn from all market movements, not only from the
moments another rule picked out.

- **On exchanges** (`spotter`): every four hours. It learns from every coin in the archive.
- **On-chain** (`scout`): every ten minutes, from the readings the app stores. Each coin is followed
  from a reading to its end, whatever it did, and a coin that vanished is looked up so its loss
  counts. It buys nothing until it has 300 examples over 10 days.

A strategy this choosy can look good on one stretch of history by luck. So it is tested on five
stretches in a row, each time with a model that only knew what came before. On 40 coins it did
about break-even after costs that way, so expect it to rest until it has learned more.

Discover shows what it is watching, and which coins come closest to a purchase.

### Arbitrage

`services/arbitrage.js` looks every two minutes and trades practice money.

- **Price gaps:** compares Binance, OKX, KuCoin and Bybit. A gap counts when it lasts until the
  next look, both order books hold $1,000, and at least 0.1% is left after 0.3% in costs. Gaps
  over 3%, or open for more than half an hour, are ignored for a day: those are namesakes, or coins
  that can't be deposited or withdrawn. Half the money waits on each exchange, so half of it earns.
- **Futures fees:** buys a coin on OKX and bets the same amount on a fall. It opens when the fee
  has paid 15% a year for three days, and closes under 5%, after 30 days, or if the price rises 50%.

These trades are copied into practice accounts at once, and skipped for people who confirm each
trade, because the prices would be gone. A price gap is bought and sold at the same moment, so it
appears under Finished trades and in the balance straight away. They don't count towards unlocking real money.

**With real money** (`services/livearb.js`): built for price gaps, and closed until the admin opens it
(see [Safety](#safety)). Each person then starts it for themselves, and the strategy must be Proven. It needs USDT on the exchange that buys and the
coin on the one that sells, because a transfer takes longer than a gap lasts. It only trades the
coins Beast bought for this, and a gap must also cover the cost of evening out both sides. Both orders go out together, at prices where
even the worst fill covers the fees. If only one side fills, the difference is traded back at once.
If that fails, or an exchange doesn't answer, it stops for that person and tells them. Futures
fees stay on practice money: they need a futures account, which the app doesn't connect to.

### Strategies the AI writes

Once a week the training also writes its own rules (`ml/lab/inventor.js`). A rule is data: two to
four conditions from a fixed list of 37, a stop loss, a target and a time limit. It is never code.

The search starts from ideas in open-source projects (`ml/lab/library.js` names each source), such
as Supertrend, MACD and Bollinger bounces. They were rewritten as rules; no code was copied. On two
years of 40 coins most of them lost money after costs, above all the ones that follow a trend. The
two that made money in both halves became strategies of their own, on practice money: **Far below
average** and **Tired sellers**. Extra model inputs in the style of Qlib and the 101 Alphas
were tested too, and left out because they didn't help reliably.

1. About 480 rules are written, and the best are changed and mixed, on the first half of history.
2. The best ten are tested on the next quarter. The more are tested, the stronger the proof needed.
3. Winners must also make money in the last quarter. At most two are added, and often none is.

They start on practice money. Only practice can prove them, because they were picked for their past
results. At most six run at once. One is retired after 20 trades without a profit, or when it has
made fewer than 20 in 90 days.

### Improving the strategies in use

The same weekly run (`ml/lab/improver.js`) takes each strategy and tries every version one step
away, about a hundred: one signal more or less, another stop, target or holding time, or resting
while the market is rising, flat or falling. The best three on the first half of history must also
beat the original on the next quarter, with 90% certainty, and on the last quarter. A winner goes on
trial on practice money beside the original and takes over only if it does better there.

Each strategy shows what it changed, and how it compares with simply holding Bitcoin.

Tested in January 2027 on six years of 190 coins, failed coins included, and left out because no
strategy got reliably better on prices it had not seen: stops that follow the price up, selling
half at the target, buying by futures fees, and favouring or avoiding new coins. On that data no
single change passed for any of the six strategies tried either. Large money movements can't be tested this way: there
is no free archive that goes back years.

### Ideas from people's own AI models

Under Account, AI model, anybody can connect a model with their own key (`services/aimodel/`): 21
cloud providers, or any public https address that works like OpenAI's API, such as an Ollama server.

- The key is tested first. Then the models it may use are listed, and a model can be chosen only
  after it solved a small sum correctly and answered in the required form.
- Once a week the `ideas` job asks each model one question: the list of 37 signals and how earlier
  ideas did. Nothing about the person is sent. Once a day it checks, free, that the key and model still work.
- Only rules the app could have written itself are kept. At most 150 a week go through the tests above.
- A wrong or expired key, an empty balance or a withdrawn model is shown on the page and sent on Telegram
  once. An outage or a used-up allowance only after three days.
- The key is encrypted like exchange keys, and never sent back, logged or put in an address. Typed
  addresses can't reach private networks, and redirects are refused (`safefetch.js`).

The owner can also set `LLM_BASE_URL`, `LLM_API_KEY` and `LLM_MODEL` on GitHub for the training itself.

### Which chain a coin is on

Coins known from exchanges show their own blockchain, from CoinGecko's free lists, refreshed weekly
(`services/homechain.js`). A coin not on those lists says "On exchanges".

## How the AI learns

Two jobs do this. Nobody has to start them.

- **Every week, on GitHub:** the full training, on every coin.
- **Every six hours, in the app (`improve`):** decides trials, updates how much each source
  counts, and judges old tips. It also builds the first versions, from about 500 days of 18
  coins, and takes over the building if the weekly training has not run for 15 days.

1. Each strategy is tested on past 4-hour prices. The first half of the period picks the rule
   and trains the model, the next quarter decides whether the model helps, and the last
   quarter is only measured.
2. It then trades on paper. Every trade stores what the AI saw and what each source said.
   Trades that the model or the evidence refuses are stored and followed to the end as well,
   and so are tips that nobody traded. That shows whether saying no was right.
3. After at least 7 days and 10 new results, or 21 days, a new version is trained on past
   prices plus those trades. Practice trades count at least three times each, and up to a
   fifth as much as all of history.
4. The new version trades on paper beside the old one. It takes over only after at least 20
   trades, with a profit, and a better average over the same period. It is dropped
   after 45 days, or after 40 trades without a profit.
5. Sources that were right count for more, and wrong ones for less, once 30 cases exist.

### Learning from everybody's trades

The strategies' models only see their own purchases. One more model, the **referee**
(`ml/lab/referee.js`), learns from everything together: strategy trades, tips, trades placed by
hand, practice and real money.

- On-chain trades teach the on-chain strategy instead, because their prices are described differently.
- Copies of a strategy's purchase count once. A thousand copies are one decision.
- A lesson holds the coin, time, direction, prices and result. Never the user, balance or size.
  Users can opt out on the AI page.
- It may warn against a tip only while refusing has been shown to help, on later trades it did
  not learn from, with 90% certainty. Until then it watches.
- Real purchases also show what trading truly costs. After 20 of them, any extra cost is used
  when testing strategies.

A strategy is marked **Proven** after 30 trades (60 without price history) over 14 days, with
profits at least 1.1 times losses, a worst fall under 25%, and 90% certainty that the average
trade makes money.

To train a model with your own tools, in `backend/`:

    npm run train:weekly -- --check --trades trades    # every coin, one CSV per strategy
    npm run model:export -- dip rows.csv               # only the 18 coins
    npm run model:import -- dip model.onnx

An imported model has to win the same trial.

### The price history

- **Every coin Gate.io has listed against USDT since January 2020**, from its free public
  archive, with what futures traders were paying. `npm run dataset` in `backend/` downloads it.
- **Coins that failed are included**, LUNA and others, as far as their names are known. A test
  on survivors only makes every strategy look good.
- Left out: dollar coins, wrapped coins and tokens that multiply a price by 3 or 5.
- A coin counts only while it trades at least $50,000 every four hours. Thinner coins are
  charged more for a round trip: 0.3%, 0.5% or 0.8%.
- Nothing is traded across a pause of over a day or a sudden threefold jump, which means the
  token was swapped or relisted.
- Coins move together, so results are averaged per day before asking whether they are luck.
- **Two gaps.** There is no history of large trades, so that input stays off until there are
  60 practice trades. On-chain coins have no complete archive: their history is made from the
  readings the app stores, and starts the day the app goes live.

For everyone, the app looks at the 18 coins in `LAB_SYMBOLS` and up to 30 more: the day's risers,
the week's risers and the most traded, above $1 million a day. It adds the coins users picked under
Discover (top performers over 24 hours or 7 days, or a search). A picked coin is bought only when a
strategy sees a good moment, only for the people who picked it, and only if enough of it is traded.
Users can also limit Beast to their own picks.

### What is kept

| Table | Holds | For |
|---|---|---|
| `lab_trades` | every strategy trade: what the AI saw, the evidence, the result | 1 year |
| `strategy_versions` | every version of every strategy | always |
| `dex_snapshots` | on-chain pools every 10 minutes; the weekly training reads them | 14 days |
| `whale_flows` | large wallet transfers | 30 days |
| `raw_signals` | tips as they arrived | 30 days |
| `money_movements` | large trades | 7 days |
| `paper_calls`, `orders` | predictions, and trades that users made | always |

The weekly training keeps larger files in a private Supabase storage space named `training`:
one price file per month, the on-chain replays, and for each run the new versions with the
practice trades they learned from.

The app reads one small file from there, `brain.json.gz`, once an hour: how much each coin is
traded, the referee, and the results of every source. Without it the app works as before.

## Safety

**One gate.** Every real order, from the AI, a tip or a button, passes the same list of checks
in `services/gate.js`. Each check answers with a reason. Real money needs all of these:

1. The admin opened real-money trading, under Admin > Status (`services/switches.js`).
2. The user switched to real money and confirmed it.
3. For the AI: a Proven strategy, and a profit from that user's own practice trades.
4. An order inside the user's limits: size, total, daily loss.
5. No stop in force, from the admin or from a run of losses. A stop on new trades leaves
   stop losses and targets working. Only Stop everything switches selling off too.

Going back to practice is always allowed, with no conditions.

**The admin's two switches** open real-money trading and real-money arbitrage for the whole app.
They work at once, on every server, and are read again before each real order. Opening one moves
nobody to real money. Closing trading stops purchases and closes arbitrage too, while coins already
held are still sold at their stops. `LIVE_TRADING_ENABLED=false` or `LIVE_ARBITRAGE_ENABLED=false`
on the server keeps a switch closed whatever the admin area says.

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
and keys should be made with withdrawals off. The Beast wallet belongs to the user; the
server's key can only swap in it and bring in USDC from a wallet its owner linked, rules Privy
enforces. Each user has their own rules, because they name that user's Beast wallet as the
only place USDC may go. The app never asks for a seed phrase.

**Linked wallets.** A person can keep their money in Phantom, MetaMask or another wallet and
sign one approval there: a spending allowance for their Beast wallet, in USDC, on one
network, up to an amount they choose ($5,000 at most). Before a purchase Beast draws only
what the Beast wallet lacks; the coin and the proceeds stay in the Beast wallet. The page
that opens inside the other wallet has no sign-in. It gets an encrypted pass that lasts 15
minutes, and the link counts only once the allowance is seen on the chain. Anyone who
approves somebody else's link lets that account spend their USDC, so the page warns about it
first and the limit is kept low.

**Limits on real money** (`services/guard.js`), on top of the trading rules a person picks:

- only the admin and up to 20 testers the admin allows may use it
- it starts at $50, and $200 on Ethereum, because the smallest trade is $5
- one purchase uses at most a tenth of everything the person has connected
- buying stops for the day after a loss of 5%, and until they agree to go on after 20%
- a backup email must exist before the Beast wallet can trade

Losses are counted on finished trades. Switching Beast off stops purchases, and open trades are still
watched. **Sell everything** pauses it and turns every coin back into dollars.

**Keys** are encrypted with a key made from `JWT_SECRET`, never logged, and never sent back to
the browser. The database's `service_role` key passes every row rule, so it stays on the server.

## The admin area

Account, Admin, or `/admin` in the bot. It opens only for the Telegram ids in
`ADMIN_CHAT_IDS`, signed in within the last day. To everyone else the server answers as
if it did not exist.

- **Status:** stop or resume trading, clear safety stops, switch a strategy off for all.
- **Jobs:** when each last ran and what it did, run now, pause. A Telegram message arrives
  when a job fails three times in a row. The job that sells at stop losses can't be paused.
- **Users:** allow real money for up to 20 testers, autopilot, move to practice, block. A blocked
  person's open trades still close. Nobody can be moved to real money from here.
- **Fees:** the fee wallet's addresses, balances, payments and daily limit.
- **Activity:** recent trades, the AI's decisions with reasons, and every admin action.

Keys and wallet details are never shown. Opening real-money trading is a switch here, for everyone at once.

## Trading by itself

With real money, a person can let Beast trade without asking. It then trades on the connected
exchange and on every chain where the Beast wallet holds USDC or a linked wallet allows it, day and night. The app says
so before it is switched on, and tells people to fund only what they can afford to lose. The
trading rules, the wallet's daily limit and the need for a proven strategy still apply.

## Everything in one balance

`/api/funds` adds up every connected exchange (all coins, not only USDT), the Beast wallet
on each chain and each linked wallet. Home and Account show the total, and it opens to show
every place and coin. Each coin is counted where it lies, so one Beast bought is counted once.
An account that can't be read is named and left out of the total. With real money on, the
balance on Home and in `/api/portfolio` comes from the same place. Practice money is never
added to it.

## The Beast wallet, step by step

One tap signs in with Telegram, makes the wallet and gives the permission. A backup email is the
second way in. Then the page asks where the money is now (an exchange, a wallet, or no crypto yet)
and shows one small step at a time. The place is kept in the database, and Beast sends a reminder
when somebody stops halfway. People can save their private keys, and add an authenticator code
for withdrawals, which doesn't touch Beast's own trades.

**Network fees.** Every swap costs a little of the network's own coin. `services/walletcare.js`
looks every two minutes. When enough money has arrived, the admin's fee wallet
(`services/onchain/feewallet.js`) sends that person their first fee, once per network. From then
on Beast swaps a little of their USDC for the fee coin when it runs low. It also turns USDT into
USDC, which every trade is paid in. If the fee wallet is empty or at its limit, the money
waits untouched and the page says the wallet is being made ready. On networks the fee wallet
doesn't hold, people are asked to send a little fee coin themselves.

## Setting up arbitrage

Practice arbitrage needs nothing. For real money, **Account, Price gaps between exchanges** asks
for two of Binance, OKX, KuCoin and Bybit, with at least $25 of USDT on each. The person sets the
most it can use and taps Start. Beast shows the coin with the most gaps between those two in the
last 30 days, the amount and the risk, and buys it with no more than half (`services/arbstart.js`).
Later it evens out both sides by trading on each. If the strategy isn't Proven or the
admin hasn't opened it, Start only puts the person on a list, and they get a message. Each exchange has its own steps and a link to its key page. For Binance the app makes
the secret half of the key itself, because Binance's ordinary keys can only read unless they
are tied to a fixed server address.

## New coins

Once an hour Beast searches all seven chains for pools opened in the last two weeks
(DexPaprika, free), and every ten minutes it refreshes their prices (DexScreener, free). A coin
is listed under **Discover** only when it is at least an hour old, its first pool is no older
than two weeks, its pool is deep enough for that chain and really traded in, it does not copy a listed coin's
ticker, and GoPlus finds nothing wrong with its
contract. The on-chain strategy looks at the same list and must still see a good moment. A
clean check is no promise: most new coins lose nearly all their value.

## Market moves

Every ten minutes Beast saves the busiest pools on Solana, Base, Ethereum, BNB Chain,
Arbitrum, Polygon and Avalanche, and the coins that moved most there and on exchanges. The
app and the bot show the strongest of each place. The chat hears about a coin at most once in
six hours, and about stablecoins only from $100 million. A price move is news for people; the
strategies don't count it as money flowing in.

## Practice and real money

Both take the same route: the same trading rules, the same choice of being asked first,
the same safety check on on-chain coins, and only coins Beast bought can be sold. The last
step differs. Real money sends an order; practice records a pretend one at the real price
and takes off the usual costs when it ends.

Three things apply to real money only: a connected exchange or wallet, a strategy or tip
source with a proven record (practice is where they earn it), and the wallet's daily limit.

Every screen says which money it shows, and red always means real. Whether Beast asks first
is kept separately for each. A practice tap or suggestion can never place a real order, even
if the person has switched since the screen was opened.

### The practice balance

Everybody starts with $1,000 of pretend money and can choose from $100 to $100,000 on the
Home page. A trade uses up part of it, and nothing is bought once it runs out. The trading
rules grow with a balance above $1,000, except for on-chain coins, because a pool could not
fill a large trade at the price shown. No trade uses more than a fifth of the balance.

Choosing a new balance sells the open practice trades and starts the profit from zero.
Finished trades are kept and still count toward unlocking real money, so losses can't be
wiped away.

## Signing in

People sign in by pressing Start in the bot and opening the app from there. Telegram tells the
server who they are. In an ordinary browser the app only shows a link to the bot.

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
