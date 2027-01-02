import test from "node:test";
import assert from "node:assert/strict";
import { config } from "../src/config.js";
import { CHOOSY_MIN, build, replay, walkForward } from "../src/ml/lab/build.js";
import { STRATEGIES, series } from "../src/ml/lab/strategies.js";
import { followReadings, replayReadings } from "../src/ml/data/onchain.js";
import { forget, scan, scoutProblem, standings, watching } from "../src/services/lab.js";
import { toWatch } from "../src/services/performers.js";
import { findRows, insertRow, insertRows, updateWhere } from "../src/store.js";

config.telegram.botToken = "";
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const A = (n) => `0x${String(n).padStart(40, "0")}`;
const pool = (over = {}) => ({ symbol: "RISE", chain: "base", address: A(1), pair_address: A(9), price_usd: 1, liquidity_usd: 400_000, volume_h24: 900_000, change_1h: 2, change_24h: 10, buys_1h: 100, sells_1h: 50, ...over });
const reading = (t, price, over = {}) => ({ symbol: "RISE", chain: "base", address: A(1), pair_address: A(9), ts: new Date(t).toISOString(), price_usd: price, liquidity_usd: 400_000, volume_usd: 900_000, price_change_1h: 2, price_change_24h: 10, buys_1h: 100, sells_1h: 50, ...over });

test("it watches today's risers, the week's risers and the busiest coins, beyond the standard list", () => {
  const coin = (symbol, d, w, v, by_default = false) => ({ symbol, change_24h: d, change_7d: w, volume_h24: v, by_default });
  const got = toWatch([coin("BTC", 50, 50, 1e9, true), coin("DAYUP", 30, null, 2e6), coin("WEEKUP", -1, 60, 2e6), coin("BUSY", -5, -5, 9e8), coin("DULL", -1, -1, 1e6)], 3);
  assert.deepEqual(got.sort(), ["BUSY", "DAYUP", "WEEKUP"]);
});

test("the strategy that scores every coin is tested only on what came after its lessons", () => {
  // Feature 0 decides the result in the first half, and means the opposite later.
  const rows = Array.from({ length: 1000 }, (_, i) => ({ t: i * HOUR, end: i * HOUR + 1, x: [i % 2, i % 3], ret: (i % 2 === 1) === i < 500 ? 0.05 : -0.05 }));
  const train = rows.map((r) => ({ ...r, x: [...r.x, ...Array(12).fill(0)] }));
  const kept = walkForward(train, 0.6);
  assert.ok(kept.length > 0 && kept.every((r) => r.t >= 499 * HOUR));
  assert.ok(kept.slice(0, 20).every((r) => r.ret < 0), "it can't know that the rule changed");
});

test("its examples are spread out, and it has to be choosy", () => {
  const bars = Array.from({ length: 900 }, (_, i) => { const p = 100 + Math.sin(i / 7) * 5; return { t: i * 4 * HOUR, o: p, h: p + 1, l: p - 1, c: p + 0.2, v: 1000 + (i % 5) }; });
  const r = replay("spotter", STRATEGIES.spotter.variants[0], series(bars));
  assert.ok(r.length > 10);
  assert.ok(r.every((x, i) => !i || x.t - r[i - 1].end >= (STRATEGIES.spotter.rest - 1) * 4 * HOUR));
  const few = Array.from({ length: CHOOSY_MIN.trades + 50 }, (_, i) => ({ t: i * MIN, ret: i % 3 ? -0.02 : 0.05, x: Array(8).fill(i % 3) }));
  assert.equal(build("scout", {}, { replays: few }).model, null, "many examples from one afternoon are not enough");
  const v = build("scout", {}, { replays: few.map((r, i) => ({ ...r, t: i * 2 * HOUR })) });
  assert.ok(v.model && v.threshold > 0);
});

test("a reading is followed to its stop, its target or its time limit", () => {
  const go = (...steps) => followReadings(1, 0, steps.map(([h, p]) => reading(h * HOUR, p)));
  assert.ok(Math.abs(go([1, 1.05], [2, 1.2]).ret - (0.2 - 0.015)) < 1e-9);
  assert.ok(go([1, 0.99], [2, 0.8]).ret < -0.2, "a fall past the stop is not softened");
  assert.equal(go([1, 1.01], [5, 1.5]), null, "nobody was looking in between");
  assert.equal(go([1, 1.01]), null);
  const day = Array.from({ length: 30 }, (_, i) => [i + 1, 1.02]);
  assert.ok(Math.abs(go(...day).ret - 0.005) < 1e-9);
});

test("all coins teach it, and one that vanished is looked up instead of forgotten", async () => {
  const now = Date.now();
  const t0 = now - 3 * DAY;
  const rows = [];
  for (let m = 0; m < 2 * 24 * 60; m += 30) rows.push(reading(t0 + m * MIN, 1 + (m % 60) / 1000, { address: A(21), symbol: "STAYS" }));
  for (let m = 0; m < 120; m += 30) rows.push(reading(t0 + m * MIN, 1, { address: A(22), symbol: "GONE" }));
  rows.push(reading(t0, 1, { address: A(23), symbol: "PEG", price_change_24h: 0.1 }));
  await insertRows("dex_snapshots", rows);
  const asked = [];
  // Other tests leave readings behind too, so only these coins are looked at.
  const barsOf = async (r) => ([21, 22, 23].map(A).includes(r.address) && asked.push(r.symbol), Array.from({ length: 26 }, (_, i) => [Math.floor((t0 + i * HOUR) / 1000) + 1, 1, 1, i > 3 ? 0.5 : 1, 1]));
  const first = await replayReadings(null, { now, gapMs: 0, barsOf });
  const of = (a) => first.replays.filter((r) => r.coin === `base:${A(a)}`);
  assert.equal(of(21).length, 2, "one at a time");
  assert.equal(of(22)[0].ret, Number((-0.08 - 0.015).toFixed(6)), "the loss counts");
  assert.ok(!of(23).length);
  assert.deepEqual([...new Set(asked)], ["GONE"]);
  const again = await replayReadings(first, { now, gapMs: 0, barsOf });
  assert.equal(again.replays.length, first.replays.length, "nothing is learned twice");
});

test("on-chain: only its favourites are bought, after a fresh look and a safety check", async () => {
  assert.equal(scoutProblem(pool()), null);
  for (const bad of [{ liquidity_usd: 900 }, { volume_h24: 10 }, { change_24h: 0.2 }, { change_1h: 90 }, { symbol: "USDC" }, { buys_1h: 1, sells_1h: 1 }]) assert.ok(scoutProblem(pool(bad)), JSON.stringify(bad));
  // A model that likes coins where more people buy than sell.
  const model = { kind: "logistic", version: 2, features: STRATEGIES.scout.features, scaler: { mean: Array(8).fill(0), std: Array(8).fill(1) }, weights: [0, 0, 0, 10, 0, 0, 0, 0], bias: -6, calib: { a: 1, b: 0, c: 0 } };
  const old = await findRows("strategy_versions", { status: "active" }, { limit: 50 });
  for (const v of old) await updateWhere("strategy_versions", { id: v.id }, { status: "retired" });
  const row = await insertRow("strategy_versions", { strategy: "scout", status: "active", source: "built", params: STRATEGIES.scout.params, model: null, onnx: null, threshold: 0, backtest: { returns: [] } });
  forget();
  const evidence = { moves: [], mood: { latest: 0 }, listed: { BTC: { price: 50_000, change_24h: 1 } } };
  const pools = [pool({ address: A(31), symbol: "LOVED", buys_1h: 190, sells_1h: 10 }), pool({ address: A(32), symbol: "TRAP", buys_1h: 195, sells_1h: 5 }), pool({ address: A(33), symbol: "LEFT", buys_1h: 185, sells_1h: 15 }), pool({ address: A(34), symbol: "SOLD", buys_1h: 20, sells_1h: 180 })];
  const pairOf = async (_c, a) => ({ ...pools.find((p) => p.address === a), ...(a === A(33) ? { buys_1h: 20, sells_1h: 180 } : {}) });
  const go = () => scan({ bars: {}, evidence, fresh: [], poolsOf: async () => pools, pairOf, safe: async (_c, a) => (a === A(32) ? ["it cannot be sold"] : []) });
  assert.equal((await go()).length, 0, "without a model it only watches");
  assert.equal((await watching()).onchain.coins, 4);
  assert.equal((await standings()).find((s) => s.id === "scout").collecting, true);
  await updateWhere("strategy_versions", { id: row.id }, { model, threshold: 0.6 });
  forget();
  const opened = await go();
  assert.deepEqual(opened.map((t) => t.symbol), ["LOVED"]);
  assert.ok(Math.abs(opened[0].stop_loss - 0.92) < 1e-9 && opened[0].probability >= 0.6);
  assert.equal((await go()).length, 0, "it already holds that one");
  const w = (await watching()).onchain;
  assert.ok(w.closest.length === 3 && w.closest[0].symbol === "TRAP" && w.chains === 1);
  await updateWhere("lab_trades", { id: opened[0].id }, { status: "settled", return_pct: 0, strategy: "gone" });
  await updateWhere("strategy_versions", { id: row.id }, { status: "retired", strategy: "gone" });
  for (const v of old) await updateWhere("strategy_versions", { id: v.id }, { status: "active" });
  forget();
});
