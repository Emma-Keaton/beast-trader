import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { fit, predictProbability } from "../src/ml/logistic.js";
import { runOnnx, toOnnx } from "../src/ml/onnx.js";
import { build, replay } from "../src/ml/lab/build.js";
import { judge } from "../src/ml/lab/record.js";
import { BAR_MS, FEATURES, STRATEGIES, WARMUP, featuresAt, series, wants } from "../src/ml/lab/strategies.js";
import { recordLive, chainBreaker, resetChainBreakers } from "../src/ml/chains.js";
import { breadthOf, readBinanceFutures, readCoinbaseTrades, readOkxFunding, readOkxTrades } from "../src/services/venues.js";
import { learnSources } from "../src/services/sourceRecord.js";
import { priceIsOff, readEvidence, sizeFor } from "../src/services/evidence.js";
import { openBets, parseGatePrints, parseStableTransfers, parseVenuePrints } from "../src/services/marketflow.js";
import { followed, forget, freshPicks, learn, onchainProblem, scan, score, settle, standings, trialVerdict } from "../src/services/lab.js";
import { considerPick, runAutoExecutor } from "../src/services/autoexec.js";
import { closePractice, practiceRecord } from "../src/services/practice.js";
import { closeOnExchange, manageExchangePositions } from "../src/services/exchangePositions.js";
import { checkPrerequisites, liveReadiness } from "../src/services/gate.js";
import { ingest } from "../src/services/signals/pipeline.js";
import { activeDevices, editSettings, findRows, getProgress, getSettings, insertRow, putSettings, setProgress, updateWhere } from "../src/store.js";

const NOW = Math.floor(Date.now() / BAR_MS) * BAR_MS + 10 * 60_000;
const device = () => `lab-${crypto.randomUUID()}`;
const calm = { value: 50, label: "Neutral", latest: 0, at: () => 0 };
const evidenceFor = (prices, moves = []) => ({ moves, mood: calm, listed: Object.fromEntries(Object.entries(prices).map(([s, price]) => [s, { price, funding: 0, change_24h: 1 }])) });

/** A repeatable random walk with waves, ending at the bar that just closed. */
function walk(seed, n = 1600) {
  let x = seed;
  const rand = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
  const bars = [];
  let c = 100;
  for (let i = 0; i < n; i++) {
    const o = c;
    c = Math.max(5, o * (1 + (rand() - 0.49) * 0.03 + Math.sin(i / 25 + seed) * 0.004));
    bars.push({ t: Math.floor(NOW / BAR_MS) * BAR_MS - (n - i) * BAR_MS, o, h: Math.max(o, c) * (1 + rand() * 0.008), l: Math.min(o, c) * (1 - rand() * 0.008), c, v: 1000 * (0.5 + rand() * (rand() > 0.93 ? 6 : 1)) });
  }
  return bars;
}
const COINS = ["BTC", "ETH", "SOL", "XRP", "ADA", "LINK"];
const HISTORY = Object.fromEntries(COINS.map((s, i) => [s, walk(i * 7919 + 17)]));

/* ── models ───────────────────────────────────────────────────────────────── */

test("the ONNX copy of a model gives the same answers", async () => {
  const X = Array.from({ length: 200 }, (_, i) => FEATURES.map((_, j) => Math.sin(i * 1.7 + j * j)));
  const y = X.map((r) => (r[0] + r[3] > 0 ? 1 : 0));
  const m = fit(X, y, { epochs: 40, featureNames: FEATURES });
  const p = await runOnnx("same", toOnnx(m).toString("base64"), X);
  p.forEach((v, i) => assert.ok(Math.abs(v - predictProbability(m, X[i])) < 1e-5));
});

test("a broken ONNX file falls back to the model, and an imported one is refused", async () => {
  const X = [FEATURES.map(() => 0), FEATURES.map(() => 1)];
  const model = fit(X, [0, 1], { epochs: 5, featureNames: FEATURES });
  assert.equal(await score({ id: "bad1", onnx: "AAAA", model }, X[1]), predictProbability(model, X[1]));
  await assert.rejects(score({ id: "bad2", onnx: "AAAA", model: null }, X[1]));
});

test("what a strategy sees never changes when later bars arrive", () => {
  const all = HISTORY.SOL;
  const at = 900;
  const [short, long] = [series(all.slice(0, at + 1)), series(all)];
  assert.deepEqual(featuresAt(short, at, short, at), featuresAt(long, at, long, at));
  for (const id of ["trend", "breakout", "dip", "surge", "bounce", "tired"]) for (const p of STRATEGIES[id].variants) assert.equal(wants(id, p, short, at, short, at), wants(id, p, long, at, long, at));
});

test("a replay enters after the signal, pays costs, and assumes the stop came first", () => {
  const flat = Array.from({ length: WARMUP + 40 }, (_, i) => ({ t: i * BAR_MS, o: 100, h: 101, l: 99, c: 100, v: 1000 }));
  const s = WARMUP + 5;
  Object.assign(flat[s], { o: 100, h: 104, l: 100, c: 104, v: 9000 }); // the surge
  Object.assign(flat[s + 1], { o: 104, h: 200, l: 50, c: 104 }); // touches both ends
  const [t] = replay("surge", { times: 3, stop: 1.5, target: 3, maxBars: 18, market: false }, series(flat));
  assert.equal(t.t, flat[s].t);
  assert.ok(t.ret < -0.01, "the stop is assumed, not the target");
});

test("the builder reports only on history it did not train on", () => {
  const v = build("surge", HISTORY, { moodAt: () => 0 });
  assert.ok(v.backtest.held_out.trades <= v.backtest.trained_on.history * 0.5);
  assert.ok(Date.parse(v.backtest.held_out_from) > Date.parse(v.backtest.from));
  assert.equal(v.model.weights.length, FEATURES.length);
});

/* ── proof ────────────────────────────────────────────────────────────────── */

const trades = (n, ret, days = 30) => Array.from({ length: n }, (_, i) => ({ return_pct: ret(i), opened_at: new Date(Date.now() - days * 86_400_000 + i * 3600_000).toISOString() }));

test("proof needs enough trades, enough days, a profit, and a good backtest", () => {
  const good = (i) => (i % 3 ? 0.02 : -0.015);
  const heldOut = Array.from({ length: 50 }, (_, i) => good(i));
  assert.equal(judge({ practice: trades(40, good), heldOut }).level, "proven");
  assert.equal(judge({ practice: trades(12, good), heldOut }).level, "promising");
  assert.equal(judge({ practice: trades(40, good, 3), heldOut }).level, "promising");
  assert.equal(judge({ practice: trades(40, () => -0.01), heldOut }).level, "weak");
  assert.equal(judge({ practice: [], heldOut: heldOut.map((r) => -r) }).level, "weak");
  assert.notEqual(judge({ practice: trades(40, good), heldOut: heldOut.map((r) => -r) }).level, "proven");
  assert.equal(judge({ practice: trades(40, good), practiceOnly: true }).level, "promising", "no backtest means more practice");
});

test("a version on trial must beat the one in use to replace it", () => {
  const start = new Date(Date.now() - 20 * 86_400_000).toISOString();
  assert.equal(trialVerdict(trades(25, () => 0.02, 19), trades(25, () => 0.01, 19), start), "promote");
  assert.equal(trialVerdict(trades(25, () => 0.005, 19), trades(25, () => 0.01, 19), start), "wait");
  assert.equal(trialVerdict(trades(5, () => 0.5, 19), [], start), "wait", "a lucky handful is not enough");
  assert.equal(trialVerdict(trades(40, () => -0.01, 19), [], start), "retire");
});

test("one losing pick copied by many people counts once toward the safety stop", () => {
  resetChainBreakers();
  for (let i = 0; i < 10; i++) recordLive("solana", -0.05, "pick-1");
  assert.equal(chainBreaker("solana").canTrade(), true);
  for (let i = 0; i < 4; i++) recordLive("solana", -0.05, `other-${i}`);
  assert.equal(chainBreaker("solana").canTrade(), false);
  resetChainBreakers();
});

/* ── evidence ─────────────────────────────────────────────────────────────── */

const move = (o) => ({ kind: "cex_trade", symbol: "SOL", side: "buy", amount_usd: 1e6, ts: new Date().toISOString(), detail: null, ...o });

test("big sellers block a purchase, big buyers do not, and copies of a ticker are ignored", () => {
  const read = (moves, who = { symbol: "SOL" }) => readEvidence(evidenceFor({ SOL: 60 }, moves), who);
  assert.match(read([move({ side: "sell", amount_usd: 8e6 })]).against, /selling SOL/);
  const buying = read([move({ amount_usd: 8e6 })]);
  assert.equal(buying.against, null);
  assert.ok(buying.flow > 0.5 && sizeFor(buying) === 1);
  assert.ok(read([move({ kind: "whale_transfer", side: "inflow", amount_usd: 9e6 })]).flow < 0, "coins sent to an exchange are about to be sold");
  assert.equal(read([move({ kind: "dex_spike", to_address: "0xabc", amount_usd: 9e6 })]).flow, 0, "a token that borrowed the name");
  assert.ok(read([move({ kind: "dex_spike", to_address: "0xABC", amount_usd: 9e5 })], { symbol: "SOL", address: "0xabc" }).flow > 0.5);
  assert.ok(read([move({ symbol: "USDC", kind: "whale_transfer", side: "inflow", amount_usd: 9e7 })]).market > 0.3);
  assert.match(read([move({ amount_usd: 8e6, ts: new Date(Date.now() - 5.9 * 3600_000).toISOString() })]).lines[0], /bought \$8\.0M/);
});

test("the new market sources are read correctly", () => {
  const [p, ...rest] = parseGatePrints("SOL", [{ id: "1", price: "60", amount: "5000", side: "sell", create_time_ms: "1798715702853.191000" }, { id: "2", price: "60", amount: "1", side: "buy", create_time_ms: "1798715702853" }]);
  assert.equal(rest.length, 0);
  assert.deepEqual([p.side, p.amount_usd, p.tx_hash], ["sell", 300_000, "SOL:1"]);

  const was = { SOL: { price: 50, coins: 1e6 } };
  assert.equal(openBets(was, { SOL: { price: 100, coins: 1e6 } }).length, 0, "a price rise alone is not new money");
  const [b] = openBets(was, { SOL: { price: 49, coins: 1.2e6 } });
  assert.deepEqual([b.side, b.detail.grew_pct], ["sell", 20]);

  const pad = (a) => `0x${"0".repeat(24)}${a.slice(2)}`;
  const log = (from, to) => ({ address: "0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599", topics: ["t", pad(from), pad(to)], data: `0x${(20n * 10n ** 8n).toString(16)}`, transactionHash: "0x1", logIndex: "0x0" });
  const [binance, someone] = ["0x28c6c06298d514db089934071355e5743bf21d60", `0x${"11".repeat(20)}`];
  const read = (l) => parseStableTransfers([l], 1e6, Date.now(), { BTC: { price: 50_000 } });
  assert.deepEqual(read(log(someone, binance)).map((m) => [m.symbol, m.side, m.amount_usd]), [["BTC", "inflow", 1e6]]);
  assert.equal(read(log(someone, someone.replace("11", "22"))).length, 0, "wallet to wallet says nothing");
});

test("OKX, Coinbase and Binance futures are read in one shape", () => {
  const okx = parseVenuePrints("okx", "ETH", readOkxTrades([{ instId: "ETH-USDT", side: "sell", sz: "400", px: "1600", tradeId: "158", ts: "1798715702853" }, { side: "buy", sz: "1", px: "1600", tradeId: "159", ts: "1798715702853" }]));
  assert.deepEqual(okx.map((m) => [m.side, m.amount_usd, m.source, m.tx_hash]), [["sell", 640_000, "okx", "ETH:158"]]);
  const [cb] = parseVenuePrints("coinbase", "BTC", readCoinbaseTrades([{ trade_id: 9, side: "sell", size: "20", price: "50000", time: "2026-12-31T11:53:51.158814Z" }]));
  assert.deepEqual([cb.side, cb.amount_usd, cb.ts], ["buy", 1e6, "2026-12-31T11:53:51.158Z"], "a resting sell order means somebody bought");

  // The same fee charged every 8, 4 and 1 hours is not the same fee.
  const t = 1634256000000;
  const f = readOkxFunding([{ instId: "BTC-USDT-SWAP", fundingRate: "0.0008", fundingTime: `${t}`, nextFundingTime: `${t + 8 * 3600_000}` }, { instId: "SOL-USDT-SWAP", fundingRate: "0.0008", fundingTime: `${t}`, nextFundingTime: `${t + 4 * 3600_000}` }, { instId: "BTC-USD-SWAP", fundingRate: "0.5", fundingTime: `${t}`, nextFundingTime: "" }]);
  assert.deepEqual([f.BTC.toFixed(6), f.SOL.toFixed(6)], ["0.000100", "0.000200"]);
  const b = readBinanceFutures([{ symbol: "BTCUSDT", markPrice: "50000", lastFundingRate: "0.0008" }, { symbol: "ARBUSDT", markPrice: "1", lastFundingRate: "0.0008" }, { symbol: "BTCUSDC", markPrice: "1", lastFundingRate: "1" }], [{ symbol: "ARBUSDT", fundingIntervalHours: 4 }]);
  assert.deepEqual([b.funding.BTC.toFixed(6), b.funding.ARB.toFixed(6), b.prices.BTC], ["0.000100", "0.000200", 50_000]);

  const rows = [...Array(40)].map((_, i) => ({ symbol: `c${i}`, price_change_percentage_24h: i < 30 ? 1 : -1 }));
  assert.deepEqual(breadthOf([...rows, { symbol: "usdt", price_change_percentage_24h: 0.01 }]), { up: 30, of: 40 });
});

test("one odd exchange cannot mislead, and a wrong price is noticed", () => {
  const data = { ...evidenceFor({ SOL: 60 }), others: { funding: [{ SOL: 0.00001 }, { SOL: 0.00002 }], prices: [{ SOL: 60.1 }, { SOL: 60.2 }] } };
  data.listed.SOL.funding = 0.01;
  assert.equal(readEvidence(data, { symbol: "SOL" }).against, null);
  assert.equal(priceIsOff(data, "SOL", 60), false);
  assert.equal(priceIsOff(data, "SOL", 57), true);
  assert.equal(priceIsOff({ others: null }, "SOL", 57), false, "no second price is not a reason to stop");
});

test("sources that were right count for more, and warnings that cost money are dropped", () => {
  const at = (i) => new Date(1.7e12 + i * BAR_MS).toISOString();
  const luck = (i) => ((i * 7919) % 13) / 13 - 0.46;
  const rows = [...Array(120)].map((_, i) => {
    const said = i % 2 ? 0.6 : -0.6;
    return { symbol: "SOL", chain: "cex", bar_at: at(i), return_pct: said * 0.05 + luck(i) * 0.02, skipped_reason: null, evidence: { by: { okx: said, gate: -said, coinbase: luck(i), breadth: said } } };
  });
  const { weights, cases, ignore } = learnSources(rows);
  assert.ok(weights.okx > 1.5 && weights.gate === 0.25, JSON.stringify(weights));
  assert.ok(Math.abs(weights.coinbase - 1) < 0.5, "a source that is only noise stays near where it started");
  assert.ok(weights.breadth > 0.5, "a watched source can earn a say");
  assert.equal(cases.okx, 120);
  assert.deepEqual(ignore, {});
  assert.deepEqual(learnSources(rows.slice(0, 20)).weights, {}, "too few cases teach nothing");
  assert.deepEqual(learnSources([...Array(5)].flatMap(() => rows.slice(0, 20))).weights, {}, "copies of one case count once");

  const refused = (ret) => learnSources([...Array(40)].map((_, i) => ({ symbol: "SOL", chain: "cex", bar_at: at(i), return_pct: ret(i), skipped_reason: "x", evidence: { by: {}, against_kind: "selling" } }))).ignore;
  assert.deepEqual(refused((i) => (i % 4 ? 0.03 : -0.02)), { selling: true });
  assert.deepEqual(refused((i) => (i % 4 ? -0.02 : 0.03)), {}, "a warning that saves money stays");

  const selling = { ...evidenceFor({ SOL: 60 }, [move({ side: "sell", amount_usd: 8e6 })]) };
  assert.equal(readEvidence({ ...selling, record: { weights: {}, ignore: { selling: true } } }, { symbol: "SOL" }).against, null);
  assert.ok(readEvidence(selling, { symbol: "SOL" }).against);
});

test("inputs without history are left alone until practice can teach them", () => {
  const live = [FEATURES.indexOf("money_flow"), FEATURES.indexOf("funding")];
  const practice = (n) => [...Array(n)].map((_, i) => ({ t: NOW + i, ret: i % 2 ? 0.02 : -0.02, x: FEATURES.map((_, j) => (live.includes(j) ? (i % 2 ? 1 : -1) : 0.1)) }));
  const weightsOf = (n) => live.map((j) => build("surge", HISTORY, { practice: practice(n) }).model.weights[j]);
  assert.deepEqual(weightsOf(20), [0, 0]);
  assert.ok(weightsOf(80).every((w) => w > 0.05), "then it learns that buying by big traders was good");
});

test("a tip against the big money is not traded automatically", async () => {
  const d = device();
  await putSettings(d, { signals: { auto_trade: true, min_confidence: 0.5 } });
  const text = "BUY SOL entry 60 stop 55 target 70";
  const against = await ingest({ deviceId: d, text, sourceType: "paste" }, { opinion: async () => ({ score: -0.8, against: "big traders are mostly selling SOL", lines: [] }) });
  assert.match(against.reason, /big traders/);
  assert.equal(against.order, undefined);
  assert.equal(against.signal.status, "new", "the user can still choose to take it");
  const plain = await ingest({ deviceId: d, text, sourceType: "paste", dedupeKey: "2", autoExecute: false }, { opinion: async () => null });
  assert.ok(plain.signal.confidence > against.signal.confidence);
});

/* ── the whole loop ───────────────────────────────────────────────────────── */

test("the lab builds strategies, opens practice trades, closes them and keeps score", async () => {
  const report = await learn({ history: HISTORY, mood: calm, now: NOW });
  assert.equal(report.surge, "ready");
  assert.equal(report.onchain, "ready");
  const [v] = await findRows("strategy_versions", { strategy: "surge", status: "active" });
  assert.ok(v.onnx, "the model was exported");

  // Make the last bar a clear surge, with the market up.
  const bars = Object.fromEntries(COINS.map((s) => [s, HISTORY[s].slice(-260).map((b) => ({ ...b }))]));
  const last = bars.SOL.at(-1);
  Object.assign(last, { c: last.o * 1.02, h: last.o * 1.0205, l: last.o * 0.999, v: 90_000 });
  await updateWhere("strategy_versions", { id: v.id }, { threshold: 0, params: { ...v.params, market: false } });
  const evidence = evidenceFor(Object.fromEntries(COINS.map((s) => [s, bars[s].at(-1).c])));
  const pairOf = async () => null;
  const opened = await scan({ now: NOW, bars, evidence, pairOf });
  const pick = opened.find((t) => t.strategy === "surge" && t.symbol === "SOL");
  assert.ok(pick, "the surge was found");
  assert.ok(pick.stop_loss < pick.entry_price && pick.take_profit > pick.entry_price);
  assert.equal((await scan({ now: NOW, bars, evidence, pairOf })).length, 0, "the same bar is traded once");
  await updateWhere("lab_trades", { id: pick.id }, { opened_at: new Date().toISOString() });
  forget();
  assert.ok((await freshPicks()).some((t) => t.id === pick.id));

  // A user copies it, once, on paper. "Only acts when this sure" holds in practice too.
  const d = device();
  await putSettings(d, { risk_level: 50 });
  const snapshotFn = async () => ({ symbol: "SOL", chain: "binance", source: "binance", price_usd: pick.entry_price });
  const unsure = await considerPick({ deviceId: d, pick: { ...pick, probability: 0.3 }, settings: await getSettings(d), snapshotFn });
  assert.match(unsure.reasons[0], /below your risk setting/);
  pick.probability = 0.6;
  const r = await considerPick({ deviceId: d, pick, settings: await getSettings(d), snapshotFn });
  assert.equal(r.action, "traded", r.reasons?.join());
  assert.equal(r.order.status, "filled_paper");
  assert.equal(r.order.strategy, "surge");
  assert.equal(r.order.due_at, pick.due_at);
  assert.equal((await considerPick({ deviceId: d, pick, settings: {}, snapshotFn })).action, "skipped");
  const moved = async () => ({ ...(await snapshotFn()), price_usd: pick.entry_price * 1.05 });
  assert.match((await considerPick({ deviceId: device(), pick, settings: {}, snapshotFn: moved })).reasons[0], /moved away/);

  // Nothing closes in between; the target closes both.
  assert.equal((await settle({ priceOf: async (t) => Number(t.entry_price) })).closed, 0);
  await settle({ priceOf: async (t) => (t.symbol === "SOL" ? pick.take_profit * 1.001 : null) });
  const [done] = await findRows("lab_trades", { id: pick.id });
  assert.equal(done.status, "settled");
  assert.match(done.exit_reason, /target/);
  assert.ok(done.return_pct > 0 && done.return_pct < done.exit_price / pick.entry_price - 1, "costs are taken off");
  await closePractice({ priceOf: async (o) => (o.device_id === d ? pick.take_profit * 1.001 : null) });
  const [order] = await findRows("orders", { device_id: d });
  assert.equal(order.status, "settled");
  assert.ok(order.pnl_usd > 0);

  const s = (await standings()).find((x) => x.id === "surge");
  assert.equal(s.practice.trades, 1);
  assert.notEqual(s.level, "proven", "one win proves nothing");
  const rec = await practiceRecord(d);
  assert.equal(rec.trades, 1);
  assert.equal(rec.proven, false);
});

test("evidence against a purchase is followed on paper but never copied", async () => {
  const bars = Object.fromEntries(COINS.map((s) => [s, HISTORY[s].slice(-260).map((b) => ({ ...b }))]));
  const last = bars.XRP.at(-1);
  Object.assign(last, { c: last.o * 1.02, h: last.o * 1.0205, l: last.o * 0.999, v: 90_000 });
  const evidence = evidenceFor(Object.fromEntries(COINS.map((s) => [s, bars[s].at(-1).c])), [move({ symbol: "XRP", side: "sell", amount_usd: 2e7, ts: new Date(NOW).toISOString() })]);
  const pick = (await scan({ now: NOW, bars, evidence, pairOf: async () => null })).find((t) => t.symbol === "XRP" && t.strategy === "surge");
  assert.match(pick.skipped_reason, /selling XRP/);
  assert.ok(!(await freshPicks(Date.parse(pick.opened_at))).some((t) => t.id === pick.id));
});

test("an on-chain coin needs a real pool, steady buying and a safety check", async () => {
  const good = { symbol: "MEME", chain: "base", price_usd: 1, liquidity_usd: 400_000, volume_h24: 900_000, change_1h: 8, change_24h: 30, buys_1h: 300, sells_1h: 150 };
  assert.equal(onchainProblem(good), null);
  for (const bad of [{ liquidity_usd: 5000 }, { change_1h: 80 }, { change_24h: 900 }, { sells_1h: 400 }, { volume_h24: 10 }]) assert.ok(onchainProblem({ ...good, ...bad }));
  const address = `0x${"ab".repeat(20)}`;
  const evidence = evidenceFor({ BTC: 50_000 }, [move({ kind: "dex_spike", chain: "base", symbol: "MEME", to_address: address, amount_usd: 9e4, ts: new Date(NOW).toISOString() })]);
  const go = (safe) => scan({ now: NOW, bars: { BTC: HISTORY.BTC.slice(-260) }, evidence, pairOf: async () => good, safe });
  assert.equal((await go(async () => ["it cannot be sold"])).length, 0);
  const [t] = await go(async () => []);
  assert.deepEqual([t.venue, t.token_mint, t.strategy], ["dex", address, "onchain"]);
  // The pool disappears: that is a loss, not a missing result.
  await updateWhere("lab_trades", { id: t.id }, { due_at: new Date(Date.now() - 3 * 86_400_000).toISOString() });
  await settle({ priceOf: async () => null });
  assert.equal((await findRows("lab_trades", { id: t.id }))[0].return_pct, -1);
});

test("a user can turn a strategy off, and autopilot off stops everything", async () => {
  const all = (await followed({})).map((s) => s.id);
  if (all.length) assert.ok(!(await followed({ strategies_off: [all[0]] })).some((s) => s.id === all[0]));
  const d = device();
  await putSettings(d, { autopilot: false });
  assert.equal((await runAutoExecutor(d, { picks: [] })).ran, false);
});

/* ── going live ───────────────────────────────────────────────────────────── */

test("live opens only after the AI's own practice trades made money", async () => {
  const d = device();
  const check = async () => (await liveReadiness(d)).checks.find((c) => c.name === "practice_profitable");
  const add = (o) => insertRow("orders", { device_id: d, mode: "paper", status: "settled", side: "BUY", symbol: "SOL", strategy: "dip", pnl_pct: 0.02, pnl_usd: 1, created_at: new Date(Date.now() - 10 * 86_400_000).toISOString(), settled_at: new Date().toISOString(), ...o });
  assert.equal((await check()).passed, false);
  for (let i = 0; i < 25; i++) await add({ strategy: null, pnl_usd: 50 });
  assert.equal((await check()).passed, false, "tips and hand-placed trades do not count");
  for (let i = 0; i < 20; i++) await add({});
  assert.equal((await check()).passed, true);
  await add({ pnl_usd: -500, pnl_pct: -0.9 });
  assert.equal((await check()).passed, false);
});

test("an unproven strategy never trades real money, even when everything else is ready", async () => {
  const r = await checkPrerequisites({ deviceId: device(), symbol: "SOL/USDT", side: "buy", notionalUsd: 20, intent: "live", exchangeId: "binance", modelBasis: "strategy", strategy: "surge" });
  assert.equal(r.checks.find((c) => c.name === "strategy_proven").passed, false);
});

const held = (d, o = {}) => insertRow("orders", { device_id: d, mode: "live", venue: "cex", side: "BUY", symbol: "SOL", status: "filled_live", exchange_id: "binance", qty: 2, filled_price: 50, notional_usd: 100, stop_loss: 45, take_profit: 60, testnet: true, ...o });

test("a coin bought on an exchange is really sold at its target, once", async () => {
  const d = device();
  await putSettings(d, { trading_mode: "live" });
  const o = await held(d);
  const sent = [];
  // The user also holds coins of their own, and the buying fee took a little.
  const deps = { balance: async () => ({ ok: true, balances: [{ asset: "SOL", free: 1.998 }] }), sell: async (_d, _e, order) => (sent.push(order), { ok: true, status: "filled", filled: order.amount, price: 60 }) };
  const [a, b] = await Promise.all([closeOnExchange(o, 60, "it reached the target", deps), closeOnExchange(o, 60, "it reached the target", deps)]);
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0].side, sent[0].amount], ["SELL", 1.998]);
  const done = a ?? b;
  assert.equal(done.status, "settled");
  assert.ok(Math.abs(done.pnl_usd - 19.8) < 0.01);
  resetChainBreakers();
});

test("a sale that fails is retried, a part sale keeps the rest, and paper mode sells nothing", async () => {
  const saved = process.env.LIVE_TRADING_ENABLED;
  process.env.LIVE_TRADING_ENABLED = "true";
  try {
    const d = device();
    await putSettings(d, { trading_mode: "live" });
    const o = await held(d);
    const balance = async () => ({ ok: true, balances: [{ asset: "SOL", free: 50 }] });
    const run = (sell, price = 44) => manageExchangePositions({ priceOf: async (x) => (x.device_id === d ? price : null), balance, sell, fills: async () => ({ ok: false, amount: 0 }) });
    const row = async () => (await findRows("orders", { id: o.id }))[0];
    await run(async () => ({ ok: true, status: "unfilled" }));
    assert.equal((await row()).status, "filled_live");
    await run(async (_d, _e, x) => (assert.equal(x.amount, 2, "never more than the app bought"), { ok: true, status: "filled", filled: 0.5, price: 44 }));
    assert.deepEqual([(await row()).status, (await row()).qty], ["filled_live", 1.5]);
    await putSettings(d, { trading_mode: "paper" });
    await run(async () => assert.fail("sold in practice mode"));
    await putSettings(d, { trading_mode: "live" });
    await run(async () => assert.fail("sold inside the range"), 50);
    await run(async (_d, _e, x) => ({ ok: true, status: "filled", filled: x.amount, price: 44 }));
    assert.equal((await row()).status, "settled");
    assert.ok(Math.abs((await row()).pnl_usd + 12.2) < 0.01, String((await row()).pnl_usd));
  } finally {
    if (saved === undefined) delete process.env.LIVE_TRADING_ENABLED;
    else process.env.LIVE_TRADING_ENABLED = saved;
    resetChainBreakers();
  }
});

/* ── introductions ────────────────────────────────────────────────────────── */

test("finished introductions are stored apart from settings, and count as setting up", async () => {
  const d = device();
  assert.deepEqual(await getProgress(d), { welcome: false, tour: false, setup: false });
  assert.deepEqual(await setProgress(d, { welcome: true, nonsense: true }), { welcome: true, tour: false, setup: false });
  await putSettings(d, { risk_level: 10 });
  assert.equal((await setProgress(d, { tour: true })).welcome, true);
  assert.equal((await getSettings(d)).risk_level, 10);
  assert.equal((await setProgress(d, { tour: false })).tour, false);
  assert.ok((await activeDevices()).includes(d), "someone who only finished the welcome still gets practice trades");
});

test("two settings saved at the same moment both survive, and nonsense is refused", async () => {
  const d = device();
  await putSettings(d, { trading_mode: "live" });
  await Promise.all([
    editSettings(d, (s) => ({ ...s, trading_mode: "paper" })),
    editSettings(d, async (s) => (await new Promise((r) => setTimeout(r, 15)), { ...s, risk_level: 20 })),
    editSettings(d, (s) => ({ ...s, currency: "NGN" })),
  ]);
  assert.deepEqual(await getSettings(d), { trading_mode: "paper", risk_level: 20, currency: "NGN" });

  const { createApp } = await import("../src/app.js");
  const srv = createApp().listen(0);
  try {
    const base = `http://127.0.0.1:${srv.address().port}/api`;
    const { token } = await (await fetch(`${base}/auth/session`, { method: "POST", headers: { "X-Device-ID": d.slice(4), "Content-Type": "application/json" }, body: "{}" })).json();
    const call = async (path, method = "GET", body) => {
      const r = await fetch(base + path, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
      return [r.status, await r.json()];
    };
    for (const bad of [{ max_order_usd: -5 }, { max_order_usd: "9999" }, { autopilot: "yes" }, { trade_authority: "root" }, { exchange_id: "nope" }, { exchanges: { __proto__x: {} } }]) assert.equal((await call("/settings", "PUT", bad))[0], 400, JSON.stringify(bad));
    // Lowering the risk and raising it again restores the limit, up to the user's own ceiling.
    await call("/settings", "PUT", { max_order_usd: 60 });
    await call("/risk", "PUT", { position: 0 });
    const low = (await call("/settings"))[1].max_order_usd;
    await call("/risk", "PUT", { position: 100 });
    const [, high] = await call("/settings");
    assert.ok(low < 60 && high.max_order_usd === 60, `${low} ${high.max_order_usd}`);
    const [, on] = await call("/settings", "PUT", { exchanges: { kraken: { apiKey: "k", apiSecret: "s" } } });
    assert.equal(on.exchange_id, "kraken", "the first exchange connected is used");
    assert.ok(!JSON.stringify(on).includes('"k"'));
    const [, off] = await call("/exchanges/kraken", "DELETE");
    assert.deepEqual([off.settings.exchanges, off.settings.exchange_id], [{}, null]);
    // A stranger's trade cannot be closed.
    const theirs = await insertRow("orders", { device_id: "someone-else", mode: "paper", side: "BUY", symbol: "SOL", status: "filled_paper", filled_price: 1, notional_usd: 1 });
    assert.equal((await call(`/trades/${theirs.id}/close`, "POST"))[0], 404);
    assert.equal((await call("/strategies/dip", "PUT", { on: false }))[0], 200);
    assert.equal((await call("/strategies"))[1].strategies.find((s) => s.id === "dip").on, false);
    assert.deepEqual((await call("/progress", "PUT", { tour: true }))[1], { welcome: false, tour: true, setup: false });
  } finally {
    srv.close();
  }
});

test("left alone, a strategy learns from its own trades and replaces itself when the new version does better", async () => {
  const id = "onchain";
  const names = STRATEGIES[id].features;
  await updateWhere("strategy_versions", { strategy: id }, { status: "retired" });
  const DAY = 86_400_000;
  // Seven days between a version starting and the next: all of it happens through the scheduled job alone.
  const run = (day) => learn({ history: HISTORY, mood: calm, now: Date.now() + day * DAY });
  const versions = () => findRows("strategy_versions", { strategy: id }, { limit: 50 });
  const trade = (v, i, ret, x, day) => insertRow("lab_trades", {
    strategy: id, version_id: v.id, symbol: `L${i}`, chain: "base", token_mint: `0x${v.id}${i}`, venue: "dex", status: "settled", skipped_reason: null, entry_price: 1,
    return_pct: ret, features: x, bar_at: new Date(Date.now() + day * DAY + i * 60_000).toISOString(), opened_at: new Date(Date.now() + day * DAY + i * 60_000).toISOString(), settled_at: new Date(Date.now() + day * DAY + i * 90_000).toISOString(),
  });
  await run(0);
  const first = (await versions()).find((v) => v.status === "active");
  assert.ok(first);
  assert.equal((await run(1))[id], "up to date", "nothing is rebuilt without new results");

  // Coins with many buyers won, the others lost.
  const said = (i) => names.map((n) => (n === "buy_share" ? (i % 2 ? 0.8 : 0.3) + ((i * 37) % 50) / 1000 : 0.1));
  for (let i = 0; i < 90; i++) await trade(first, i, i % 2 ? 0.08 : -0.06, said(i), 2);
  assert.equal((await run(9))[id], "new version on trial");
  const second = (await versions()).find((v) => v.status === "testing");
  assert.ok(second.model.weights[names.indexOf("buy_share")] > 0, "it learned what the winners had in common");
  assert.ok(second.threshold > 0 && second.onnx);
  assert.ok((await score(second, said(1))) >= second.threshold && (await score(second, said(0))) < second.threshold);
  assert.equal((await run(10))[id], "trial running", "it must prove itself first");

  for (let i = 0; i < 25; i++) await trade(second, i, 0.05, said(1), 11);
  assert.equal((await run(12))[id], "promoted");
  const now = await versions();
  assert.equal(now.find((v) => v.id === second.id).status, "active");
  assert.equal(now.find((v) => v.id === first.id).status, "retired");
});
