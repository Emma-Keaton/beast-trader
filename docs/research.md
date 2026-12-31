# Research

What was tested, and what it means for the app. Short version: the plumbing works, and no
strategy has yet shown a dependable profit.

## The five strategies, December 2026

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
