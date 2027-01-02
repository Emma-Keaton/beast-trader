/**
 * Well-known trading ideas, as starting points for the strategy writer.
 *
 * They are described in many open-source projects. Only the ideas are used here,
 * rewritten as rules from `inventor.js`; no code was copied. Each one is tested
 * like any rule the app writes itself, and most are expected to fail.
 *
 * To add one: describe it with the conditions in `inventor.js`, name where it
 * comes from, and check the licence first. MIT, Apache and BSD are fine. Code
 * under the GPL (freqtrade's strategies, for example) must not be copied in here,
 * or this whole app would have to be published under the GPL too.
 */
const JESSE = "jesse-ai/example-strategies (MIT)";
const QUANT = "je-suis-tm/quant-trading (Apache-2.0)";
const HUMMINGBOT = "hummingbot/hummingbot (Apache-2.0)";
const LEAN = "QuantConnect/Lean (Apache-2.0)";
const QLIB = "microsoft/qlib, Alpha158 (MIT)";
const ALPHAS = "101 Formulaic Alphas, Kakushadze 2016 (paper)";
const ML4T = "Machine Learning for Trading (MIT)";
const FREQ = "idea also seen in freqtrade-strategies (GPL: no code used)";
const PAPERS = "time-series momentum, in many papers";
const rule = (name, from, when, [stop, target, maxBars], market = false) => ({ name, from, when: Object.entries(when).map(([is, value]) => ({ is, value })), stop, target, maxBars, market });

export const LIBRARY = [
  rule("Turtle breakout", JESSE, { new_high: 20, above_average: 100 }, [2, 6, 42]),
  rule("Donchian breakout, busy", JESSE, { new_high: 40, busy: 1.5 }, [2, 6, 42], true),
  rule("RSI pullback in an uptrend", JESSE, { above_average: 200, oversold: 40 }, [3, 1.5, 12]),
  rule("MACD with a long average", JESSE, { above_average: 100, turning_up: 1 }, [2, 4, 30]),
  rule("Two-bar panic in an uptrend", JESSE, { above_average: 200, panic: 10 }, [3, 1.5, 12]),
  rule("Bollinger breakout", JESSE, { far_above: 2, above_average: 50 }, [2, 4, 30]),
  rule("KDJ turn", JESSE, { low_turn: 30, above_average: 100 }, [2, 3, 18]),
  rule("Average crossover", JESSE, { averages_up: 200, above_average: 20 }, [3, 6, 42]),
  rule("Dual thrust", JESSE, { day_break: 0.5, averages_up: 50 }, [1.5, 3, 18]),

  rule("Bollinger squeeze", QUANT, { squeezed: 1.5, new_high: 20 }, [1.5, 4, 30]),
  rule("Awesome oscillator", QUANT, { speeding_up: 1, turning_up: 1 }, [2, 4, 30]),
  rule("Smoothed candles", QUANT, { rising_run: 2, above_average: 50 }, [2, 4, 30]),
  rule("Parabolic SAR", QUANT, { dots_below: 1, averages_up: 50 }, [2, 4, 30]),
  rule("Hammer after a fall", QUANT, { hammer: 2, fell: 3 }, [2, 3, 18]),

  rule("Bollinger bounce", HUMMINGBOT, { far_below: 2, above_average: 200 }, [3, 2, 18]),
  rule("MACD turn low in the band", HUMMINGBOT, { turning_up: 1, far_below: 1.5 }, [2, 3, 18]),
  rule("Supertrend", HUMMINGBOT, { above_trail: 3, averages_up: 50 }, [2, 6, 42]),

  rule("Recent winners", LEAN, { week_up: 10, rose: 3 }, [3, 6, 42], true),
  rule("RSI, both averages up", LEAN, { oversold: 35, averages_up: 200 }, [3, 2, 18]),

  rule("Traded more as it falls", QLIB, { trade_against: 0.6, far_below: 1.5 }, [2, 3, 18]),
  rule("Steady climb above fair price", QLIB, { above_paid: 42, trending: 25, calm: 0.025 }, [2, 4, 30]),
  rule("Price against volume", ALPHAS, { trade_against: 0.3, closes_low: 0.3, above_average: 100 }, [2, 2, 12]),
  rule("Strong finish on volume", ALPHAS, { closes_high: 0.85, busy: 2, above_paid: 42 }, [2, 3, 18]),
  rule("Cheap against what was paid", ML4T, { below_paid: 42, panic: 5, averages_up: 200 }, [3, 2, 18]),

  rule("Trend with strength", FREQ, { trending: 25, averages_up: 50, turning_up: 1 }, [2, 4, 30]),
  rule("Oversold below the band", FREQ, { oversold: 30, far_below: 2 }, [3, 3, 18]),
  rule("Stretched and money leaving", FREQ, { stretched_down: 100, money_left: 20 }, [3, 3, 18]),
  rule("Nine lower closes", FREQ, { tired_sellers: 9, oversold: 35 }, [2.5, 3, 18]),
  rule("Volatility jump", FREQ, { burst: 1, above_average: 50 }, [1.5, 4, 30]),

  rule("Momentum over a week", PAPERS, { week_up: 10, above_average: 100 }, [3, 6, 42], true),
  rule("Quiet dip in an uptrend", PAPERS, { above_average: 200, fell: 3, quiet: 0.7 }, [2.5, 3, 18]),
];
