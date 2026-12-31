/** History for training outside the app: the same trades and inputs the builder uses. */
import { UNIVERSE, market, moodHistory } from "../../services/bars.js";
import { replay } from "./build.js";
import { series } from "./strategies.js";

export async function fetchedMarket() {
  const [bars, mood] = await Promise.all([market(UNIVERSE, 3000, { gapMs: 800 }), moodHistory()]);
  return { bars, moodAt: mood.at };
}

export function historicalTrades(id, params, { bars, moodAt }) {
  const btc = series(bars.BTC);
  const btcIndex = new Map(btc.t.map((t, i) => [t, i]));
  return Object.values(bars).flatMap((b) => replay(id, params, series(b), { btc, btcIndex, moodAt })).sort((a, b) => a.t - b.t);
}
