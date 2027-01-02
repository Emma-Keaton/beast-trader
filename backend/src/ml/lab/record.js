/**
 * Is a track record good enough to risk money on?
 *
 * One place answers that for every strategy, from results the strategy could
 * not have been fitted to: practice trades, and the part of history held back
 * from training.
 */
import { maxDrawdown, profitFactor } from "../stability.js";
import { probabilisticSharpeRatio, returnMoments } from "../stats.js";

export const PROOF = {
  minTrades: 30,
  /** Without history to lean on, practice has to carry the whole case. */
  minTradesPracticeOnly: 60,
  minDays: 14,
  minProfitFactor: 1.1,
  maxDrawdown: 0.25,
  /** How sure we must be that the average trade makes money. */
  minCertainty: 0.9,
};

/** What a round trip costs: fees, plus the price moving while we trade. */
export const costOf = (venue) => (venue === "dex" ? 0.015 : venue === "arb" ? 0 : 0.003); // an arbitrage value already has its fees taken off

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);

/** The size each trade is judged at: a tenth of the account, never all of it. */
const SLICE = 0.1;

export function summary(returns) {
  const wins = returns.filter((r) => r > 0).length;
  return {
    trades: returns.length,
    win_rate: returns.length ? wins / returns.length : null,
    average: returns.length ? mean(returns) : null,
    total: returns.reduce((s, x) => s + x, 0),
    profit_factor: returns.length ? Math.min(profitFactor(returns), 99) : null,
    max_drawdown: maxDrawdown(returns.map((r) => r * SLICE)),
  };
}

/** Chance that the true average is above zero, allowing for lumpy results. */
export function certainty(returns) {
  if (returns.length < 10) return null;
  const m = returnMoments(returns);
  if (!(m.std > 0)) return null;
  return probabilisticSharpeRatio(m.sharpe, 0, m.T, m.skewness, m.kurtosis);
}

/**
 * What simply holding Bitcoin would have done instead.
 * @param trades finished trades: `{ from, to, ret }`, times in ms
 * @param bars   Bitcoin's prices, oldest first
 * @returns `average`: Bitcoin over the same hours as each trade. `strategy` and
 *   `bitcoin`: both since the first trade, the strategy using a tenth of the
 *   balance each time. Null without prices that reach back far enough.
 */
export function againstBitcoin(trades, bars, now = Date.now()) {
  if (!trades.length || !(bars?.length > 1)) return null;
  const step = bars[1].t - bars[0].t;
  const since = Math.min(...trades.map((t) => t.from));
  if (since < bars[0].t) return null;
  const priceAt = (t) => {
    let [lo, hi] = [0, bars.length - 1];
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (bars[mid].t <= t) lo = mid;
      else hi = mid - 1;
    }
    const b = bars[lo];
    return b.o + (b.c - b.o) * Math.min(1, Math.max(0, (t - b.t) / step));
  };
  return {
    since: new Date(since).toISOString(),
    average: mean(trades.map((t) => priceAt(t.to) / priceAt(t.from) - 1)),
    strategy: trades.reduce((s, t) => s + t.ret, 0) * SLICE,
    bitcoin: priceAt(now) / priceAt(since) - 1,
  };
}

/**
 * @param practice  settled practice trades, oldest first: `{ return_pct, opened_at }`
 * @param heldOut   returns from the held-back part of history
 * @param chosen    it was picked because its held-back results were good
 * @returns `{ level, reasons, practice, certainty }`, where level is
 *   proven | promising | learning | weak
 */
export function judge({ practice, heldOut = [], practiceOnly = false, chosen = false, minDays = PROOF.minDays, now = Date.now() }) {
  const rets = practice.map((t) => Number(t.return_pct)).filter(Number.isFinite);
  const s = summary(rets);
  const days = practice.length ? (now - Date.parse(practice[0].opened_at)) / 86_400_000 : 0;
  const need = practiceOnly ? PROOF.minTradesPracticeOnly : PROOF.minTrades;
  // A strategy picked out of hundreds owes its past results partly to luck. Only practice can vouch for it.
  const sure = certainty(chosen ? rets : [...heldOut, ...rets]);
  const recent = mean(rets.slice(-Math.max(10, Math.floor(rets.length * 0.4))));
  const missing = [];
  if (rets.length < need) missing.push(`${need - rets.length} more finished practice trades`);
  if (days < minDays) missing.push(`${Math.ceil(minDays - days)} more days of practice`);
  if (!(s.total > 0)) missing.push("a profit in practice");
  else {
    if (s.profit_factor < PROOF.minProfitFactor) missing.push("wins that clearly outweigh losses");
    if (!(recent > 0)) missing.push("a profit in its latest trades");
  }
  if (s.max_drawdown > PROOF.maxDrawdown) missing.push("smaller losing streaks");
  if (!practiceOnly && !(mean(heldOut) > 0)) missing.push("a profit when tested on past prices");
  if (sure === null || sure < PROOF.minCertainty) missing.push("stronger evidence that it is not luck");

  const enough = rets.length >= 10;
  const looksGood = enough ? s.total > 0 : practiceOnly || mean(heldOut) > 0;
  const level = !missing.length ? "proven" : looksGood ? (enough ? "promising" : "learning") : "weak";
  return { level, missing, practice: { ...s, days: Math.floor(days) }, held_out: summary(heldOut), certainty: sure, needed_trades: need };
}
