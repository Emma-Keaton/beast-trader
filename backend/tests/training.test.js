import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { isCoin, load, monthsBetween, readBars, update } from "../src/ml/data/archive.js";
import { follow, replayOnchain } from "../src/ml/data/onchain.js";
import { lessons, replay } from "../src/ml/lab/build.js";
import { BAR_MS, FEATURES, WARMUP, series } from "../src/ml/lab/strategies.js";
import { buildWide, byDay, fundingLookup, stretches } from "../src/ml/lab/wide.js";
import { UNLIKELY, learn, practiceOf, report, scan } from "../src/services/lab.js";
import { judgeTips, refusedTips, tipOutcome } from "../src/services/signals/hindsight.js";
import { findRows, insertRow, insertRows, updateWhere } from "../src/store.js";

const HOUR = 3_600_000;
const T0 = Date.UTC(2023, 0, 1);

function walk(seed, n, { start = T0, price = 100, volume = 50_000 } = {}) {
  let x = seed;
  const rand = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
  const d = { t: [], o: [], h: [], l: [], c: [], v: [], funding: [] };
  let c = price;
  for (let i = 0; i < n; i++) {
    const o = c;
    c = Math.max(price / 20, o * (1 + (rand() - 0.49) * 0.03 + Math.sin(i / 25 + seed) * 0.004));
    d.t.push(start + i * BAR_MS); d.o.push(o); d.c.push(c);
    d.h.push(Math.max(o, c) * (1 + rand() * 0.008)); d.l.push(Math.min(o, c) * (1 - rand() * 0.008));
    d.v.push(volume * (0.5 + rand() * (rand() > 0.93 ? 6 : 1)));
  }
  return d;
}

test("archive rows are read in the archive's own column order, and impossible ones dropped", () => {
  assert.deepEqual(readBars([[28800, 5, 11, 12, 9, 10], [14400, 5, 11, 12, 9, 10], [43200, 5, 11, 10, 9, 10], [7, 5, 11, 12, 9, 10]]), [[14400, 10, 12, 9, 11, 5], [28800, 10, 12, 9, 11, 5]]);
  assert.deepEqual(["BTC", "PEPE", "USDC", "BTC3L", "ETHBEAR", "WBTC", "1INCH"].map(isCoin), [true, true, false, false, false, false, true]);
  assert.deepEqual(monthsBetween("2025-11", "2026-02"), ["2025-11", "2025-12", "2026-01", "2026-02"]);
});

test("an interrupted download continues, keeps failed coins, and never saves a month with holes", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "beast-archive-"));
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; fs.rmSync(dir, { recursive: true, force: true }); });
  let broken = true;
  let files = 0;
  const csv = (month) => gzipSync(`${Date.UTC(+month.slice(0, 4), +month.slice(4) - 1, 1) / 1000},5,11,12,9,10\n`);
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("currency_pairs")) return Response.json([{ base: "BTC", quote: "USDT", buy_start: 0 }, { base: "NEW", quote: "USDT", buy_start: Date.UTC(2024, 1, 5) / 1000 }]);
    if (!url.includes("gatedata")) return new Response("", { status: 404 });
    const [, kind, month, coin] = /org\/(.+)\/(\d{6})\/([A-Z0-9]+)_USDT/.exec(url);
    files++;
    if (kind.startsWith("futures")) return new Response("", { status: 404 });
    if (coin === "NEW" && month === "202402" && broken) return new Response("", { status: 500 });
    const lived = coin === "BTC" || (coin === "NEW" && month >= "202402") || (coin === "LUNA" && month === "202401");
    return lived ? new Response(csv(month)) : new Response("", { status: 404 });
  };
  const opts = { from: "2024-01", to: "2024-02", log: () => {} };
  // Retries wait for real seconds, so let them pass at once here.
  const later = globalThis.setTimeout;
  globalThis.setTimeout = (fn, _ms, ...a) => later(fn, 0, ...a);
  t.after(() => { globalThis.setTimeout = later; });
  await assert.rejects(update(dir, opts), /500/);
  assert.equal(fs.readdirSync(dir).filter((f) => f.startsWith("prices")).length, 0);
  broken = false;
  await update(dir, opts);
  const d = load(dir);
  assert.deepEqual(d.months, ["2024-01", "2024-02"]);
  assert.deepEqual(Object.fromEntries(Object.entries(d.coins).map(([k, c]) => [k, c.t.length])), { BTC: 2, LUNA: 1, NEW: 1 });
  assert.equal(d.coins.BTC.h[0], 12);
  files = 0;
  await update(dir, opts);
  assert.equal(files, 0, "nothing is downloaded twice");
  assert.equal(load(dir).id, d.id);
});

test("a relisted coin is never traded across the break, and a dead one is sold at its last price", () => {
  const a = walk(3, 400);
  const b = walk(5, 400, { start: T0 + 500 * BAR_MS, price: 900 });
  const joined = Object.fromEntries(["t", "o", "h", "l", "c", "v"].map((k) => [k, [...a[k], ...b[k]]]));
  const parts = stretches(joined, b.t.at(-1));
  assert.deepEqual(parts.map((p) => [p.bars.length, p.ended]), [[400, true], [400, false]]);

  const flat = Array.from({ length: WARMUP + 10 }, (_, i) => ({ t: i * BAR_MS, o: 100, h: 101, l: 99, c: 100, v: 1000 }));
  Object.assign(flat[WARMUP + 5], { h: 104, l: 100, c: 104, v: 9000 });
  for (const k of [6, 7, 8, 9]) Object.assign(flat[WARMUP + k], { o: 104, h: 104, l: 103.5, c: 103.5 });
  const rule = [{ times: 3, stop: 2.5, target: 4, maxBars: 30, market: false }, series(flat)];
  assert.equal(replay("surge", ...rule).length, 0, "still open when the data ends");
  const [sold] = replay("surge", ...rule, { ended: true });
  assert.ok(Math.abs(sold.ret - (103.5 / 104 - 1 - 0.003)) < 1e-9);
});

test("past funding is read per hour, only from the past, and not when stale", () => {
  const at = fundingLookup([[0, 0.0008], [8 * 3600, 0.0016], [16 * 3600, 0.0024]]);
  assert.equal(at(1000), 0, "one payment does not say how often it is paid");
  assert.ok(Math.abs(at(9 * HOUR) - 2) < 1e-9);
  assert.ok(Math.abs(at(15 * HOUR) - 2) < 1e-9, "the next payment is not known yet");
  assert.equal(at(80 * HOUR), 0);
});

const market = () => ({ id: "test", months: [], coins: Object.fromEntries(["BTC", "ETH", "SOL", "XRP", "ADA", "LINK", "OLD"].map((s, i) => [s, walk(i * 7919 + 17, s === "OLD" ? 1200 : 4000)])) });

test("the wide builder trains early, measures late, and ignores coins nobody trades", () => {
  const data = market();
  data.coins.DUST = walk(99, 4000, { volume: 10 });
  const { surge } = buildWide(["surge"], data, { core: ["BTC", "ETH"] });
  assert.equal(surge.model.weights.length, FEATURES.length);
  assert.ok(!surge.trades.some((r) => r.symbol === "DUST"));
  assert.ok(surge.trades.some((r) => r.symbol === "OLD"), "a coin that stopped trading still teaches");
  const { every_coin: all, held_out: own, held_out_from: from } = surge.backtest;
  assert.ok(all.trades >= own.trades && all.days <= all.trades);
  assert.ok(own.trades <= surge.trades.filter((r) => r.watched && r.t >= Date.parse(from)).length, "only coins the app would watch");
  assert.equal(surge.backtest.every_coin_unfiltered.trades, surge.trades.filter((r) => r.t >= Date.parse(from)).length);
  // Changing only the last quarter must not change what was chosen.
  const altered = market();
  for (const c of Object.values(altered.coins)) for (let i = 3200; i < c.t.length; i++) for (const k of ["o", "h", "l", "c"]) c[k][i] *= 1 + (i - 3200) / 800;
  assert.deepEqual(buildWide(["surge"], altered).surge.params, surge.params);
});

test("days count once however many coins moved, and practice is heard beside a long history", () => {
  assert.deepEqual(byDay([{ t: 1, ret: 1 }, { t: 2, ret: 3 }, { t: 86_400_001, ret: -1 }]), [2, -1]);
  const x = FEATURES.map(() => 1);
  const row = { t: 0, ret: 1, x };
  assert.equal(lessons(Array(100).fill(row), Array(70).fill(row)).length, 100 + 210);
  assert.equal(lessons(Array(100_000).fill(row), Array(1000).fill(row)).length, 120_000);
  assert.equal(lessons(Array(100_000).fill(row), Array(10).fill(row)).length, 100_500);
  const few = lessons([], [row], [FEATURES.indexOf("money_flow")])[0].x;
  assert.deepEqual([few[FEATURES.indexOf("money_flow")], few[FEATURES.indexOf("funding")]], [0, 1]);
});

/* ── on-chain ─────────────────────────────────────────────────────────────── */

const reading = (ts, over = {}) => ({ symbol: "PUP", address: "Mint1111111111111111111111111111111111111", pair_address: "Pool1", chain: "solana", ts: new Date(ts).toISOString(), price_usd: 1, liquidity_usd: 400_000, volume_usd: 900_000, price_change_1h: 8, price_change_24h: 40, buys_1h: 300, sells_1h: 100, ...over });

test("on-chain readings become practice, once each, and a stop costs what it would have", async () => {
  const start = Date.UTC(2026, 5, 1);
  await insertRows("dex_snapshots", [
    reading(start), reading(start + 600_000), // the same coin, still held
    reading(start + 600_000, { address: "Other", pair_address: "Pool2" }),
    reading(start, { address: "Quiet", price_change_1h: 1 }),
    reading(start, { address: "NoCounts", buys_1h: null }),
    reading(start + 60 * HOUR),
  ]);
  const bars = (r) => Array.from({ length: 50 }, (_, i) => [Math.ceil(Date.parse(r.ts) / HOUR) * 3600 + i * 3600, 1, 1.05, r.pair_address === "Pool2" && i === 3 ? 0.5 : 0.97, 1]);
  const opts = { barsOf: async (r) => bars(r), gapMs: 0, now: start + 200 * HOUR, btc: () => 2 };
  const first = await replayOnchain(null, { ...opts, max: 1 });
  assert.deepEqual([first.replays.length, first.upTo], [1, new Date(start).toISOString()]);
  const all = await replayOnchain(first, opts);
  assert.equal(all.replays.length, 3);
  const stopped = all.replays.find((r) => r.coin.endsWith("Other"));
  assert.ok(Math.abs(stopped.ret - (0.88 - 1 - 0.015)) < 1e-9);
  assert.equal(stopped.x.length, 8);
  assert.equal(stopped.x[5], 0.02);
  assert.equal((await replayOnchain(all, opts)).replays.length, 3, "nothing is counted twice");
  assert.equal(follow(1, start, bars(reading(start)).map(([t]) => [t, 40, 41, 39, 40])), null, "prices of something else are refused");
});

/* ── what was turned down ─────────────────────────────────────────────────── */

test("a refused tip is followed to its stop, its target, or two days", () => {
  const t0 = T0;
  const bars = Array.from({ length: 14 }, (_, i) => ({ t: t0 + i * BAR_MS, o: 100, h: 101, l: 99, c: 100 }));
  bars[4] = { ...bars[4], h: 111, l: 94 };
  const tip = (over) => ({ side: "buy", created_at: new Date(t0 - 60_000).toISOString(), structured: { stop_loss: null, take_profits: [] }, ...over });
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`);
  near(tipOutcome(tip({}), bars), -0.003);
  near(tipOutcome(tip({ structured: { stop_loss: 95, take_profits: [110] } }), bars), -0.053);
  near(tipOutcome(tip({ structured: { stop_loss: 90, take_profits: [110] } }), bars), 0.097);
  near(tipOutcome(tip({ side: "sell", structured: { stop_loss: 120, take_profits: [95] } }), bars), 0.047);
  near(tipOutcome(tip({ structured: { stop_loss: 130, take_profits: [] } }), bars), -0.003);
  assert.equal(tipOutcome(tip({ created_at: new Date(t0 + 8 * BAR_MS).toISOString() }), bars), null);
});

test("each tip is judged once, and one tip sent to many people counts once", async () => {
  const now = Date.now();
  const at = new Date(now - 80 * HOUR).toISOString();
  const row = (device_id, over = {}) => insertRow("ai_signals", { device_id, source_type: "telegram", kind: "trade", symbol: "ETH", side: "buy", structured: {}, parser: "rules", status: "new", posted_at: at, created_at: at, judged: false, ...over });
  await Promise.all([row("a"), row("b"), row("c", { status: "executed" }), row("d", { symbol: "GONE" })]);
  await row("e", { created_at: new Date(now).toISOString() });
  const from = Math.ceil((now - 80 * HOUR) / BAR_MS) * BAR_MS;
  const barsOf = async (s) => {
    if (s === "GONE") throw new Error("not listed");
    return Array.from({ length: 20 }, (_, i) => ({ t: from + i * BAR_MS, o: 100, h: 111, l: 99, c: 110 }));
  };
  assert.equal((await judgeTips({ now, barsOf })).judged, 4);
  assert.equal((await judgeTips({ now, barsOf })).judged, 0);
  const r = await refusedTips();
  assert.equal(r.trades, 1);
  assert.ok(Math.abs(r.average - 0.097) < 1e-6);
});

/* ── into the app ─────────────────────────────────────────────────────────── */

test("a weekly version goes on trial, the app then leaves building to it, and trades the model refuses are followed", async () => {
  const now = Math.floor(Date.now() / BAR_MS) * BAR_MS + 600_000;
  const start = now - 600_000 - 1600 * BAR_MS;
  const d = Object.fromEntries(["BTC", "ETH", "SOL", "XRP", "ADA", "LINK"].map((s, i) => [s, walk(i * 7919 + 17, 1600, { start })]));
  const bars = Object.fromEntries(Object.entries(d).map(([s, c]) => [s, c.t.map((t, i) => ({ t, o: c.o[i], h: c.h[i], l: c.l[i], c: c.c[i], v: c.v[i] }))]));
  const mood = { value: 50, label: "Neutral", latest: 0, at: () => 0 };
  await learn({ history: bars, mood, now });
  const [active] = await findRows("strategy_versions", { strategy: "surge", status: "active" });
  const wide = { params: active.params, model: active.model, threshold: 0.999, backtest: { dataset: "abc", returns: [], trained_on: { history: 9, practice: 0 } } };
  assert.equal((await learn({ built: { surge: wide }, now })).surge, "new version on trial");
  assert.equal((await findRows("strategy_versions", { strategy: "surge", status: "testing" }))[0].backtest.dataset, "abc");
  const later = await learn({ history: bars, mood, now: now + 10 * 24 * HOUR, force: false });
  assert.ok(Object.values(later).some((r) => /weekly training/.test(r)), JSON.stringify(later));

  // Force a purchase signal on the last bar, then let the new model refuse it.
  const last = bars.ETH.at(-1);
  const before = bars.ETH.at(-2).c;
  Object.assign(last, { o: before, l: before * 0.999, h: before * 1.041, c: before * 1.04, v: 5e6 });
  await updateWhere("strategy_versions", { strategy: "surge", status: "testing" }, { params: { times: 2, stop: 1.5, target: 3, maxBars: 18, market: false } });
  const listed = Object.fromEntries(Object.entries(bars).map(([s, b]) => [s, { price: b.at(-1).c, funding: 0, change_24h: 1 }]));
  const opened = await scan({ now, bars, evidence: { moves: [], mood, listed } });
  const refused = opened.find((t) => t.symbol === "ETH" && t.skipped_reason === UNLIKELY);
  assert.ok(refused, "a refused trade is still written down");
  await updateWhere("lab_trades", { id: refused.id }, { status: "settled", return_pct: -0.04, settled_at: new Date(now).toISOString() });
  assert.ok((await practiceOf("surge")).some((p) => p.ret === -0.04), "and it teaches the next version");
  assert.deepEqual((await report()).blocked.model, { trades: 1, average: -0.04 });
});
