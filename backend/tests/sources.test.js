import test from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { isRecap, parseSignal } from "../src/services/signals/parse.js";
import { callsIn, follow, judgeSource } from "../src/services/signals/verify.js";
import { channelHistory } from "../src/services/signals/history.js";
import { catalogue, measureSources, seedSources, suggestions } from "../src/services/signals/catalogue.js";
import { ingest, savePrefs, sourceTrust } from "../src/services/signals/pipeline.js";
import { everyonesTrades, realFills } from "../src/services/lessons.js";
import { forgetBrain, refereeAgainst, saveBrain, thinCoin } from "../src/services/brain.js";
import { INPUTS, buildReferee, inputsFor, lessonsFrom, strategyLessons } from "../src/ml/lab/referee.js";
import { BAR_MS, series } from "../src/ml/lab/strategies.js";
import { deleteRow, findRows, getSettings, insertRow, insertRows, updateRow } from "../src/store.js";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const kind = (t) => parseSignal(t).kind;

test("a post celebrating an old call is not a new call", () => {
  const won = "🎉 Target Hit - TP1\n💎 Symbol: AIXBTUSDT\n📊 Action: LONG\n📍 Entry: 0.022348\n🎯 Exit: 0.023252\n💰 Profit: 20.25% (5x)";
  assert.notEqual(kind(won), "trade");
  assert.notEqual(kind("OGUSDT LONG UPDATE - TP1 HIT, CLOSE 40%, MOVE SL TO ENTRY"), "trade");
  assert.notEqual(kind("COIN: #IOSTUSDT Direction: Short Target 1: 0.001320$✔️ Target 2: 0.001280$✔️ 220% Profits booked with 10x"), "trade");
  assert.ok(isRecap(won, true));
  // Advice about later targets is part of many real calls.
  const real = parseSignal("#JASMYUSDT 30m\nLong Entry Zone: 0.005928-0.005651\nTarget 1: 0.006035\nTarget 2: 0.006141\nStop-Loss: 0.005549\nAfter reaching the first target you can put the rest of the position to breakeven");
  assert.equal(real.kind, "trade");
  assert.equal(real.stop_loss, 0.005549);
});

test("numbered lists, bullets, #SOLUSD and counts are read as people mean them", () => {
  const listed = parseSignal("#LONG 🟢\n#COMP/USDT\nBUY :\n\n1) 24.75- 100%\n\nTake Profit Targets :\n1)🟩 25.00\n2)🟩 25.25\n3)🟩 25.61\n\n🟥 SL : 24.40 - 100%");
  assert.deepEqual([listed.entry, listed.stop_loss, listed.take_profits], [[24.75], 24.4, [25, 25.25, 25.61]]);
  const dots = parseSignal("🆕 $HYPEUSDT\n🟢 BUY\nEntry Price: 31.03\n🎯 Targets: • 32.03 • 33.3\n⛔️ Stop Loss: 30.0");
  assert.deepEqual([dots.entry, dots.take_profits, dots.stop_loss], [[31.03], [32.03, 33.3], 30]);
  assert.equal(parseSignal("Pair: #SOLUSD BUY Signal Entry=104.12 Stop Loss=103.65 TP=105.05").symbol, "SOL");
  assert.deepEqual(parseSignal("$DASH 🟢 LONG\n\n3 AI agents independently called the same trade").entry, []);
  assert.deepEqual(parseSignal("Buy BTC, buy 60000 to 61000, SL 58000").entry, [60000, 61000]);
  assert.notEqual(kind("Whale 0x4ff9, who FOMOed into a long on $ETH, is now down over a million dollars. He is still holding the long and has not said anything about it to anybody since last week, when it all began."), "trade");
});

const hourlyBars = (n, from, price = () => 100) => Array.from({ length: n }, (_, i) => ({ t: from + i * HOUR, o: price(i), h: price(i) * 1.001, l: price(i) * 0.999, c: price(i), v: 1000 }));

test("a call is followed from the first price after the post, and never taken when the app would refuse it", async () => {
  const t0 = Date.UTC(2026, 0, 1);
  const bars = hourlyBars(200, t0, (i) => (i < 20 ? 100 : 110));
  const [call] = await callsIn([{ at: new Date(t0 + 9.5 * HOUR).toISOString(), text: "BTC/USDT long entry 100 SL 95 TP 108" }, { at: new Date(t0 + 12 * HOUR).toISOString(), text: "BTC/USDT long entry 100 SL 95 TP 108" }]);
  assert.equal(follow(call, bars), 0.077); // to the target at 108, less costs
  assert.equal((await callsIn([{ at: new Date(t0).toISOString(), text: "🎉 BTC/USDT long target 1 hit" }])).length, 0);
  assert.equal(follow({ ...call, at: t0 + 30 * HOUR }, bars), null, "the price had left the entry zone");
  assert.equal(follow(call, []), null);
});

test("a source is good only when it made money in both periods", () => {
  const to = Date.now();
  const from = to - 360 * DAY;
  const every = (ret) => Array.from({ length: 90 }, (_, i) => ({ at: from + (i * 4 + 1) * DAY, ret: ret(i) }));
  assert.equal(judgeSource(every((i) => (i % 3 ? 0.03 : -0.02)), { from, to }).verdict, "good");
  assert.equal(judgeSource(every((i) => (i < 60 ? (i % 3 ? 0.06 : -0.02) : -0.01)), { from, to }).verdict, "unproven", "its good time is over");
  assert.equal(judgeSource(every((i) => (i % 3 ? -0.03 : 0.02)), { from, to }).verdict, "loses");
  assert.equal(judgeSource(every(() => 0.03).slice(0, 12), { from, to }).verdict, "unproven", "too few calls");
});

test("a channel's past is read page by page until the wanted date", async () => {
  const post = (id, day) => `<div class="tgme_widget_message_wrap"><div data-post="x/${id}"><div class="tgme_widget_message_text">p${id}</div><time datetime="2026-01-${String(day).padStart(2, "0")}T00:00:00+00:00"></time></div></div>`;
  const pages = { "": [30, 40], 30: [10, 20], 10: [5, 6] };
  const asked = [];
  const fetchFn = async (url) => { const b = new URL(url).searchParams.get("before") ?? ""; asked.push(b); return new Response((pages[b] ?? []).map((id) => post(id, Math.ceil(id / 2))).join("")); };
  const got = await channelHistory("x", { since: "2026-01-04", fetchFn });
  assert.deepEqual(got.map((p) => p.text), ["p10", "p20", "p30", "p40"].filter((t) => Number(t.slice(1)) / 2 >= 4));
  assert.deepEqual(asked, ["", "30", "10"]);
});

test("the weekly check measures known channels, and only passes on what may be shown", async () => {
  const now = Date.now();
  await insertRow("signal_sources", { device_id: "dev-src-owner-0001", source_type: "channel", source_ref: "privatefriends", source_name: "@privatefriends", is_active: true, settled_signals: 0, winning_signals: 0, total_pnl_pct: 0 });
  const bars = hourlyBars(366 * 24, now - 366 * DAY, (i) => (Math.floor(i / 24) % 2 ? 103 : 100));
  const historyOf = async (ref) => (ref === "ggshot" ? Array.from({ length: 80 }, (_, i) => ({ at: new Date(now - (350 - i * 4) * DAY).toISOString(), text: "BTC/USDT long now SL 90 TP 102" })) : []);
  const got = await measureSources({ now, historyOf, barsOf: async () => bars });
  const gg = got.sources.find((s) => s.ref === "ggshot");
  assert.ok(gg.calls >= 30 && gg.found === 80 && gg.known);
  assert.ok(got.sources.some((s) => s.ref === "privatefriends" && !s.known));
  assert.ok(!suggestions(got.sources).some((s) => s.ref === "privatefriends"), "what one person follows is not shown to others");
  assert.equal(got.cases.length, gg.calls);
  // The next run fetches only what is new.
  const since = [];
  await measureSources({ now, kept: got.kept, historyOf: async (ref, o) => (ref === "ggshot" && since.push(o.since), []), barsOf: async () => bars });
  assert.equal(since[0], got.kept.channels.ggshot.until);
});

test("nobody is given a source that has not passed, and removed ones stay removed", async (t) => {
  t.after(async () => saveBrain({}));
  assert.ok((await catalogue()).length > 10);
  await saveBrain({ sources: [{ type: "channel", kind: "tips", ref: "goodone", name: "@goodone", known: true, verdict: "good", average: 0.01 }, { type: "channel", kind: "tips", ref: "badone", name: "@badone", known: true, verdict: "loses", average: -0.01 }] });
  await seedSources("dev-src-new-00001");
  const mine = await findRows("signal_sources", { device_id: "dev-src-new-00001" });
  assert.deepEqual(mine.map((s) => s.source_ref), ["goodone"]);
  await deleteRow("signal_sources", "dev-src-new-00001", { id: mine[0].id });
  await seedSources("dev-src-new-00001");
  assert.equal((await findRows("signal_sources", { device_id: "dev-src-new-00001" })).length, 0);
  await saveBrain({ sources: [{ type: "channel", ref: "badone", verdict: "loses" }] });
  await seedSources("dev-src-new-00002");
  assert.equal((await getSettings("dev-src-new-00002"))?.sources_seeded, undefined, "still open to the first one that passes");
});

test("a source known to lose starts with less trust, and its own rules win over the general ones", async (t) => {
  const none = { settled_signals: 0, winning_signals: 0, total_pnl_pct: 0 };
  assert.equal(sourceTrust(none, { verdict: "loses" }), 0.3);
  assert.equal(sourceTrust(none, null), 0.5);
  assert.ok(sourceTrust({ settled_signals: 20, winning_signals: 14, total_pnl_pct: 0.4 }, { verdict: "loses" }) > 0.5);

  const deviceId = "dev-src-rules-001";
  await savePrefs(deviceId, { auto_trade: true, max_position_usd: 100 });
  const source = await insertRow("signal_sources", { device_id: deviceId, source_type: "channel", source_ref: "somebody", source_name: "@somebody", is_active: true, ...none, auto_trade: false, max_position_usd: 20 });
  const deps = { opinion: async () => null, snapshotFn: async () => ({ symbol: "BTC", price_usd: 60_000, source: "binance", chain: "binance" }) };
  const text = "BTC/USDT long entry 60000 SL 58000 TP 63000";
  const off = await ingest({ deviceId, text, sourceType: "channel", source, dedupeKey: "a" }, deps);
  assert.equal(off.signal.status, "new", "read, but left for the user");
  await updateRow("signal_sources", source.id, { auto_trade: true });
  const on = await ingest({ deviceId, text, sourceType: "channel", source: { ...source, auto_trade: true }, dedupeKey: "b" }, deps);
  assert.equal(on.signal.status, "executed", on.reason);
  assert.ok(on.order.notional_usd <= 20);
  t.after(() => deleteRow("signal_sources", deviceId, { id: source.id }));
});

test("everybody's trades become lessons once each, without names, and only with consent", async () => {
  const at = new Date(Date.UTC(2026, 5, 1, 9)).toISOString();
  const order = (device_id, extra = {}) => ({ device_id, symbol: "LSN", chain: "binance", venue: "cex", side: "BUY", mode: "paper", status: "settled", limit_price: 10, filled_price: 10, stop_loss: 9, take_profit: 12, pnl_pct: 0.1, filled_at: at, created_at: at, settled_at: at, ...extra });
  await savePrefs("dev-les-private-1", { share_results: false });
  await insertRows("orders", [
    order("dev-les-0000001"), order("dev-les-0000002", { pnl_pct: 0.2, mode: "live" }), // one decision, two people
    order("dev-les-private-1", { symbol: "LSNHIDDEN" }),
    order("dev-les-0000001", { symbol: "LSNCOPY", strategy: "dip", lab_trade_id: "00000000-0000-4000-8000-000000000001" }),
    order("dev-les-0000001", { symbol: "LSNTEST", testnet: true }),
    order("dev-les-0000001", { symbol: "LSNEXIT", side: "SELL", mode: "live" }),
    order("dev-les-0000001", { symbol: "LSNPOOL", venue: "dex", chain: "solana", token_mint: "Mint1" }),
  ]);
  const got = (await everyonesTrades()).filter((c) => c.symbol.startsWith("LSN"));
  assert.deepEqual(got.map((c) => c.symbol).sort(), ["LSN", "LSNPOOL"]);
  const one = got.find((c) => c.symbol === "LSN");
  assert.equal(one.people, 2);
  assert.ok(Math.abs(one.ret - 0.15) < 1e-9);
  assert.ok(!JSON.stringify(got).includes("dev-les"));
  assert.equal((await realFills()).cex.extra, null, "too few real purchases to say");
});

const wave = (n, seed) => { let c = 100; return series(Array.from({ length: n }, (_, i) => { const o = c; c = o * (1 + Math.sin(i / 9 + seed) * 0.01 + Math.sin(i * 7.3 + seed) * 0.006); return { t: Date.UTC(2025, 0, 1) + i * BAR_MS, o, h: Math.max(o, c) * 1.004, l: Math.min(o, c) * 0.996, c, v: 1000 + 500 * Math.sin(i / 3) }; })); };

test("the referee gets a vote when refusing helps, and none when it does not", async (t) => {
  const [btc, coin] = [wave(2100, 1), wave(2100, 2)];
  const seriesOf = (s) => ({ BTC: btc, AAA: coin })[s] ?? null;
  const cases = (ret) => Array.from({ length: 900 }, (_, k) => {
    const i = 230 + k * 2;
    return { t: coin.t[i] + BAR_MS + 1000, symbol: "AAA", chain: "cex", side: k % 4 ? "buy" : "sell", kind: k % 3 ? "tip" : "hand", entry: coin.close[i], stop: null, target: null, ret: ret(k, coin.close[i] / coin.close[i - 6] - 1) };
  });
  const rising = lessonsFrom(cases((k, m) => (m > 0 ? 0.03 : -0.03) + (k % 5 === 0 ? -0.02 : 0)), seriesOf);
  assert.ok(rising.length > 850 && rising[0].x.length === INPUTS.length);
  const good = buildReferee(rising);
  assert.equal(good.helps, true, JSON.stringify(good.record));
  const noise = buildReferee(lessonsFrom(cases((k) => (((k * 7919) % 101) / 101 - 0.6) * 0.06), seriesOf));
  assert.equal(noise.helps, false, JSON.stringify(noise.record));
  assert.equal(buildReferee(rising.slice(0, 50)), null);
  assert.equal(strategyLessons([{ t: 1, ret: 0.1, x: new Array(14).fill(0.02) }], { stop: 2, target: 3 })[0].x.length, INPUTS.length);
  // A bet on a fall sees the market upside down.
  const buy = inputsFor({ side: "buy", kind: "tip", entry: 100 }, coin, 500, btc, 500);
  const sell = inputsFor({ side: "sell", kind: "tip", entry: 100 }, coin, 500, btc, 500);
  assert.equal(sell[0], -buy[0]);

  t.after(() => saveBrain({}));
  const asBars = (c) => c.t.slice(-260).map((_, k) => { const i = c.n - 260 + k; return { t: Date.now() - (260 - k) * BAR_MS - 1000, o: c.open[i], h: c.high[i], l: c.low[i], c: c.close[i], v: c.volume[i] }; });
  const barsOf = async (s) => asBars(s === "BTC" ? btc : coin);
  await saveBrain({ referee: { ...good, threshold: 1.1 }, coins: { DUSTY: 900, AAA: 5e6 } });
  assert.match(await refereeAgainst({ symbol: "AAA", side: "buy" }, { barsOf }), /lost money/);
  await saveBrain({ referee: { ...good, threshold: 1.1, helps: false }, coins: { DUSTY: 900, AAA: 5e6 } });
  assert.equal(await refereeAgainst({ symbol: "AAA", side: "buy" }, { barsOf }), null, "no vote, no opinion");
  assert.match(await thinCoin("DUSTY"), /too little/);
  assert.equal(await thinCoin("AAA"), null);
  assert.equal(await thinCoin("NEVERSEEN"), null);
  forgetBrain();
  assert.ok(gzipSync(JSON.stringify(good)).length < 20_000);
});

test("storage survives a dropped connection", async (t) => {
  const { config } = await import("../src/config.js");
  const { fetchStored } = await import("../src/ml/data/vault.js");
  const [real, url] = [globalThis.fetch, config.supabaseUrl];
  t.after(() => { globalThis.fetch = real; config.supabaseUrl = url; });
  config.supabaseUrl = "https://storage.test";
  let n = 0;
  globalThis.fetch = async () => { if (++n === 1) throw new TypeError("fetch failed"); return new Response("hello"); };
  assert.equal(String(await fetchStored("x")), "hello");
  assert.equal(n, 2);
});

test("a coin named by its contract address is a call, and is priced by that address", async () => {
  const coin = "J8PSdNP3QewKq2Z1JJJFDMaqF7KcaiJhR7gbr5KZpump";
  for (const text of [`i just aped $ember\nlet's see\n${coin}`, `top blasted $ember on robinhood\n3m mc is so free\n${coin}`, `just bought $5k of $EMBER ${coin}`]) {
    const s = parseSignal(text);
    assert.deepEqual([s.kind, s.side, s.symbol, s.address, s.timeframe], ["trade", "buy", "EMBER", coin, null], text);
  }
  assert.equal(parseSignal(`hearing things about $ember ${coin}`).side, null);
  assert.equal(parseSignal(`i bought $ember last week and sold it today ${coin}`).side === "buy", false);
  assert.equal(parseSignal("MicroStrategy bought more $BTC").side, null);
  assert.equal(parseSignal(`This wallet bought $ember ${coin}`).side, null, "somebody else's trade");

  const now = Date.now();
  const asked = [];
  const historyOf = async (ref) => (ref === "elenatrenches" ? [{ at: new Date(now - 10 * DAY).toISOString(), text: `i just aped $BTC ${coin}` }] : []);
  const coinBarsOf = async (address, at, hours) => (asked.push(address), Array.from({ length: hours }, (_, i) => ({ t: at + i * 3_600_000, o: 1, h: 2, l: 1, c: 2 })));
  const barsOf = async () => assert.fail("the ticker's own prices belong to another coin");
  const got = await measureSources({ now, historyOf, barsOf, coinBarsOf });
  const one = got.sources.find((s) => s.ref === "elenatrenches");
  assert.deepEqual([one.calls, one.average, asked], [1, 0.985, [coin]]);
  assert.equal(got.cases.length, 0);
  await measureSources({ now, kept: got.kept, historyOf: async () => [], barsOf, coinBarsOf });
  assert.equal(asked.length, 1, "a known answer is not looked up again");
});
