# Research

What was tested, and what it means for the app. Short version: the plumbing works. One
strategy, Buy the dip, looks good on past prices and still has to prove itself in practice.

## Every coin since 2020, December 2026

1,629 coins, January 2020 to November 2026, failed coins included. These are the trades of
the last quarter (about 20 months), which were not used for training. After costs.

| Strategy | Trades | Won | Average trade | Sure it makes money |
|---|---|---|---|---|
| **Buy the dip, with its AI filter** | 458 | 50% | **+0.84%** | 93.5% |
| Buy the dip, without the AI | 1,506 | 44% | -0.30% | 50% |
| Follow big money | 15,743 | 33% | -0.94% | 0% |
| New highs | 1,822 | 32% | -1.03% | 0% |
| Ride the trend | 3,185 | 36% | -1.43% | 0% |

- The AI filter is what makes the dip strategy work. On its own the rule loses.
- Four strategies were tried, so 93.5% is a little flattering. Practice trades decide.
- On the 18 coins the app buys there were only 24 dip trades (+0.95%). Buying more coins
  would give it more chances.

## Tip channels and news, December 2026

A year of posts, traded the way the app would have.

- **None of the 27 Telegram channels that gave at least 15 calls passed.** Nine lost money over
  30 calls or more; most of the others had too few calls that could be followed. The closest, `ggshot`, made +0.73% over 101 calls, but only +0.23% in
  the last four months, and advertises over 90% accuracy.
- Many calls could not be followed at all: the price had already left the entry zone.
- **None of 12 news outlets passed.** Buying on good headlines and betting against bad ones
  lost 0.1% to 0.9% each time.
- **A trap:** through Google News, three outlets looked excellent, up to +1.27% a trade.
  Over 75% of those headlines carried only a date, so they were "published" before the move they
  described. With exact times the effect was gone.
- **Two memecoin channels** were added on request. `elenatrenches`: 9 calls in a year, 5 with
  prices, 3 of them up after 1.5% costs. One coin (EMBER, 10 times in three days) makes up almost the
  whole result, and one text was posted three times as if it were new. `cryptolyxecalls`: mostly chat,
  bare addresses and casino adverts; 1 readable call. Three addresses it posted alone changed by
  +19%, +7% and -82% in three days. Both have far too few calls to judge.
- **Copying successful traders does not work either.** Of 1,699 random Hyperliquid accounts, 61
  to 76 had made money by a chosen date and still held $20,000. Only 30% to 39% of those made money
  afterwards, about the same as everybody else.
- **The shared model** was 50% sure to help when it learned from tips alone, and 88% when
  strategy trades were added. It needs 90%, so it has no vote yet.

## The five strategies on 18 coins, December 2026

Tested on about 500 days of 4-hour prices for 18 coins. These results are from the last
quarter, which was not used for training.

- **Buy the dip** was the only one to make money: 50 trades, 76% won, +1.89% on average after
  costs. Fifty trades in one period can still be luck.
- **Ride the trend, New highs and Follow big money** lost money.
- **Rising on-chain coins** has no price history to test on.

## Nine years of daily prices, October 2026

14 large coins, 3,332 days. `node backend/scripts/research.js` repeats it.

| Question | Answer |
|---|---|
| Can direction be predicted 1 to 3 days ahead? | No. 47 to 52% right |
| Can it be predicted 2 to 4 weeks ahead? | Slightly. Strong moves kept going 56% of the time over 30 days |
| Do large moves reverse? | No, they continue more often. Betting on a reversal lost |
| Can the size of moves be predicted? | Yes, by far the clearest result (rank correlation 0.187) |
| Does buying the top gainers beat holding everything? | No. 8.14% a month against 8.14% |

What changed because of it: the main forecast looks 14 days ahead, the reversal model has no
vote, position size follows expected movement, and results are compared with simply holding.

## Small Solana coins, October 2026

8 pairs, 21 days of 15-minute prices. Moves continued 46 to 50% of the time, so the slight
trend found in large coins **did not carry over**. Three weeks is little data. Costs were
small next to the price swings, so costs are not what stands in the way.

## Traps already met

- **Great results on few trades.** The best of 16 settings made 7.9% a trade, on 13 trades.
  That is noise, which is why a minimum number of trades is required.
- **Trying many things and keeping the best.** Models trained on the same trades are one
  experiment, not several. The promotion rules count them that way.
- **Confidence that means the opposite.** One model was right 49.5% of the time overall and
  44% when most sure. Confidence is now checked against past results.
- **Everything says buy in a rising market.** That shows nothing until the market falls.
- **Judging too early.** Forecasts for 14 days were once scored after 3 hours.
- **An old good record hiding a bad month.** Recent results are now judged separately.

## Projects studied

| Project | Taken from it |
|---|---|
| purged-cross-validation | Keeping overlapping periods out of the test data |
| RD-Agent | One part proposes, a separate one decides |
| FinRL | Doing nothing when the market looks like nothing seen before |
| qlib | Checking that no input was known only later |
| nautilus_trader | Combining requests that arrive together |
| Kronos | Optional forecasts, run separately because it needs a graphics card |

freqtrade, hummingbot, vectorbt, backtrader and lumibot need Python on the server. Projects
where a language model writes the trading code were left out: nobody can check the result.
