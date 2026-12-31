/**
 * What the weekly training found, as one small file in the free Supabase file
 * storage. GitHub writes it; the app reads it here and keeps it for an hour.
 *
 *   coins     how much each coin on the exchange archive is really traded
 *   referee   the model that learned from everybody's trades (ml/lab/referee.js)
 *   sources   how every known tip source did in the past
 *   fills     what real purchases cost beyond the expected price
 *
 * Without the file every function answers "don't know", never an error.
 */
import fs from "node:fs";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { config } from "../config.js";
import { TtlCache } from "../core/cache.js";
import { predictProbability } from "../ml/logistic.js";
import { fetchStored, store, vaultReady } from "../ml/data/vault.js";
import { closedBefore, inputsFor } from "../ml/lab/referee.js";
import { series } from "../ml/lab/strategies.js";
import { closedBars } from "./bars.js";

const FILE = "brain.json.gz";
const local = () => path.join(config.dataDir, FILE);
const cache = new TtlCache({ max: 2, staleMs: 6 * 3_600_000, name: "brain" });
export const forgetBrain = () => cache.clear();

export async function saveBrain(brain) {
  const body = gzipSync(JSON.stringify(brain));
  if (vaultReady) await store(FILE, body);
  else {
    fs.mkdirSync(config.dataDir, { recursive: true });
    fs.writeFileSync(local(), body);
  }
  forgetBrain();
}

export const brain = () =>
  cache.fetch("brain", async () => {
    try {
      if (!vaultReady && !fs.existsSync(local())) return {};
      return JSON.parse(gunzipSync(vaultReady ? await fetchStored(FILE) : fs.readFileSync(local())));
    } catch (err) {
      console.warn("[brain] not available:", err.message);
      return {};
    }
  }, 3_600_000);

/** Below this many dollars traded per four hours, the price on the screen is not one anybody gets. */
export const MIN_TRADED = 50_000;

/** Why a listed coin should be left alone, or null. A coin nobody measured gets the benefit of the doubt. */
export async function thinCoin(symbol) {
  const traded = (await brain()).coins?.[symbol];
  return traded !== undefined && traded < MIN_TRADED ? `${symbol} is traded too little to get a fair price` : null;
}

/**
 * Do trades like this one tend to lose? Null when the referee has no vote, does
 * not know the coin, or sees nothing wrong.
 */
export async function refereeAgainst({ symbol, side, entry, stop, target, kind = "tip", mood = 0, flow = 0, funding = 0 }, { barsOf = closedBars } = {}) {
  const { referee } = await brain();
  if (!referee?.helps || !referee.model) return null;
  const [bars, btcBars] = await Promise.all([barsOf(symbol, 260), barsOf("BTC", 260)]);
  if (bars.length < 210 || btcBars.length < 210) return null;
  const [c, btc] = [series(bars), series(btcBars)];
  const now = Date.now();
  const x = inputsFor({ side, kind, entry: entry ?? c.close[c.n - 1], stop, target }, c, closedBefore(c, now), btc, closedBefore(btc, now), { mood, flow, funding });
  return x && predictProbability(referee.model, x) < referee.threshold ? "most similar trades by other people lost money" : null;
}
