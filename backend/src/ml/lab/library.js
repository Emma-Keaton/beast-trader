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
const rule = (name, from, when, [stop, target, maxBars], market = false) => ({ name, from, when: Object.entries(when).map(([is, value]) => ({ is, value })), stop, target, maxBars, market });

export const LIBRARY = [
  rule("Turtle breakout", JESSE, { new_high: 20, above_average: 100 }, [2, 6, 42]),
  rule("Donchian breakout, busy", JESSE, { new_high: 40, busy: 1.5 }, [2, 6, 42], true),
  rule("RSI pullback in an uptrend", JESSE, { above_average: 200, oversold: 40 }, [3, 1.5, 12]),
  rule("MACD-style trend", JESSE, { above_average: 50, week_up: 5, strong: 55 }, [2, 4, 30], true),
  rule("Bollinger bounce", JESSE, { above_average: 200, new_low: 20 }, [3, 2, 18]),
  rule("Bollinger squeeze", QUANT, { calm: 0.015, new_high: 20 }, [1.5, 4, 30]),
  rule("Dual thrust", QUANT, { rose: 3, closes_high: 0.85, busy: 1.5 }, [1.5, 3, 18]),
  rule("Hammer after a fall", QUANT, { fell: 6, closes_high: 0.7, busy: 2 }, [2, 3, 18]),
  rule("Momentum over a week", "time-series momentum, in many papers", { week_up: 10, above_average: 100 }, [3, 6, 42], true),
  rule("Quiet dip in an uptrend", "time-series momentum, in many papers", { above_average: 200, fell: 3, quiet: 0.7 }, [2.5, 3, 18]),
];
