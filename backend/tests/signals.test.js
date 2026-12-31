import test from "node:test";
import assert from "node:assert/strict";
import { parseSignal } from "../src/services/signals/parse.js";
import { ground, interpret } from "../src/services/signals/interpret.js";
import { executeSignal, ingest, savePrefs, sourceTrust, stillValid } from "../src/services/signals/pipeline.js";
import { parseChannelHtml, resolveSource } from "../src/services/signals/sources.js";
import { findRows } from "../src/store.js";

const dev = () => `signal-test-${Math.random().toString(36).slice(2, 12)}`;
const snapshotFn = async ({ symbol }) => ({ symbol, price_usd: 150, source: "binance", chain: "binance" });

test("a templated signal is read completely", () => {
  const s = parseSignal("🟢 LONG $SOL\nEntry: 148 - 151\nSL: 142\nTP1: 160\nTP2: 172.5\nLeverage 10x");
  assert.equal(s.kind, "trade");
  assert.equal(s.symbol, "SOL");
  assert.equal(s.side, "buy");
  assert.deepEqual(s.entry, [148, 151]);
  assert.equal(s.stop_loss, 142);
  assert.deepEqual(s.take_profits, [160, 172.5]);
  assert.equal(s.clarity, 1);
});

test("leverage and target numbering are never mistaken for prices", () => {
  const s = parseSignal("BTC/USDT short 10x, entry 60,000 stop loss 62k targets 58000, 56000, 54k");
  assert.equal(s.side, "sell");
  assert.deepEqual(s.entry, [60000]);
  assert.equal(s.stop_loss, 62000);
  assert.deepEqual(s.take_profits, [58000, 56000, 54000]);
});

test("a stop on the wrong side of the entry is dropped, not traded", () => {
  const s = parseSignal("Buy ETHUSDT entry 3000 SL 3200 TP 3300");
  assert.equal(s.stop_loss, null);
  assert.ok(s.warnings.length);
  assert.ok(s.clarity < 0.85);
});

test("text with no direction, or both, is never given one", () => {
  for (const t of ["SOL looks interesting", "buy or sell BTC here?", "don't buy ETH now", "SOL stop loss hit"]) {
    assert.equal(parseSignal(t).side, null, t);
  }
});

test("a whale alert is a whale movement, not a trade", () => {
  const s = parseSignal("🚨 12,000 #BTC (720,500,000 USD) transferred from unknown wallet to #Binance");
  assert.equal(s.kind, "whale");
  assert.equal(s.symbol, "BTC");
  assert.equal(s.whale.amount_usd, 720_500_000);
  assert.equal(s.whale.flow, "inflow");
});

test("model output cannot introduce anything the message does not say", () => {
  const text = "thinking about loading SOL around 150";
  const s = ground(text, { kind: "trade", symbol: "SCAM", side: "buy", entry: [150], stop_loss: 1, take_profits: [999], address: "0xbad" }, parseSignal(text));
  assert.equal(s.symbol, "SOL");
  assert.deepEqual(s.entry, [150]);
  assert.equal(s.stop_loss, null);
  assert.deepEqual(s.take_profits, []);
  assert.equal(s.address, null);
});

test("the model is skipped for clear signals and its failure falls back to rules", async () => {
  let calls = 0;
  const fetchFn = async () => {
    calls++;
    throw new Error("down");
  };
  await interpret("Buy SOL entry 150 sl 140 tp 170", { fetchFn, useModel: true });
  assert.equal(calls, 0);
  const s = await interpret("buy SOL", { fetchFn, useModel: true });
  assert.equal(calls, 1);
  assert.equal(s.parser, "rules");
});

test("the same message twice produces one signal", async () => {
  const deviceId = dev();
  const msg = { deviceId, text: "Buy SOL entry 150 sl 140 tp 170", sourceType: "channel", dedupeKey: "channel:x/1" };
  assert.ok((await ingest(msg)).signal);
  assert.equal((await ingest(msg)).duplicate, true);
});

test("a buy signal buys, and a sell signal sells what was bought", async () => {
  const deviceId = dev();
  await savePrefs(deviceId, { auto_trade: true });
  const send = (text) => ingest({ deviceId, text, sourceType: "channel" }, { snapshotFn });
  const early = await send("Short SOL entry 150 sl 161 tp 130");
  assert.deepEqual([early.signal.status, /holds none/.test(early.reason)], ["blocked", true], "practice can't sell what it doesn't hold, like real money");
  const r = await send("Buy SOL entry 150 sl 140 tp 170");
  assert.equal(r.signal.status, "executed", r.reason);
  assert.deepEqual([r.order.side, r.order.mode, r.order.signal_id], ["BUY", "paper", r.signal.id]);
  assert.ok(r.order.notional_usd <= 50);
  const s = await send("Short SOL entry 150 sl 160 tp 130");
  assert.equal(s.signal.status, "executed", s.reason);
  assert.deepEqual([s.order.id, s.order.status], [r.order.id, "settled"]);
});

test("two executors racing for one signal place one order", async () => {
  const deviceId = dev();
  const { signal } = await ingest({ deviceId, text: "Buy SOL entry 150 sl 140 tp 170", sourceType: "paste", autoExecute: false });
  const results = await Promise.all([1, 2, 3].map(() => executeSignal(deviceId, signal, { confirmed: true, snapshotFn })));
  assert.equal(results.filter((r) => r.order).length, 1);
  assert.equal((await findRows("orders", { device_id: deviceId })).length, 1);
});

test("one user cannot execute another user's signal", async () => {
  const { signal } = await ingest({ deviceId: dev(), text: "Buy SOL entry 150 sl 140 tp 170", sourceType: "paste", autoExecute: false });
  assert.equal((await executeSignal(dev(), signal, { confirmed: true, snapshotFn })).order, undefined);
});

test("stale signals and moved markets are not chased", async () => {
  const deviceId = dev();
  await savePrefs(deviceId, { auto_trade: true });
  const old = await ingest({ deviceId, text: "Buy SOL entry 150 sl 140 tp 170", sourceType: "channel", postedAt: Date.now() - 3600_000 }, { snapshotFn });
  assert.equal(old.signal.status, "blocked");
  const s = parseSignal("Buy SOL entry 150 sl 140 tp 170");
  assert.equal(stillValid(s, 151), null);
  assert.match(stillValid(s, 160), /entry zone/);
  assert.match(stillValid({ ...s, entry: [] }, 139), /stop loss/);
  assert.match(stillValid({ ...s, entry: [] }, 171), /first target/);
});

test("trust follows results, slowly", () => {
  const src = (settled_signals, winning_signals, total_pnl_pct) => ({ settled_signals, winning_signals, total_pnl_pct });
  assert.equal(sourceTrust(null), 0.5);
  assert.ok(sourceTrust(src(2, 2, 0.1)) < 0.6);
  assert.ok(sourceTrust(src(50, 40, 1)) > 0.7);
  assert.ok(sourceTrust(src(50, 40, -1)) <= 0.45);
});

test("only public Telegram channels that can be read are accepted", async () => {
  const page = { fetchFn: async () => new Response("<html></html>") };
  const none = { fetchFn: async () => new Response(null, { status: 302, headers: { location: "https://t.me/x" } }) };
  for (const v of ["@SomeChannel", "https://t.me/s/SomeChannel", "https://web.telegram.org/k/#@somechannel"]) assert.equal((await resolveSource("channel", v, page)).ref, "somechannel", v);
  for (const type of ["twitter", "website", "stocktwits", undefined]) await assert.rejects(resolveSource(type, "https://example.com/feed", page), /only public Telegram channels/);
  for (const v of ["https://example.com/feed", "https://127.0.0.1/", "a", "@x/../y"]) await assert.rejects(resolveSource("channel", v, page), /enter a public channel name/, v);
  await assert.rejects(resolveSource("channel", "@privateone", none), /no public page/);
  assert.equal((await resolveSource("channel", "@slowday", { fetchFn: async () => { throw new Error("timeout"); } })).ref, "slowday", "our own trouble does not stop the user");
});

test("channel pages are parsed", () => {
  const [p] = parseChannelHtml('<div class="tgme_widget_message_wrap"><div data-post="chan/7"><div class="tgme_widget_message_text js-message_text" dir="auto">Buy <b>SOL</b><br/>SL 140 &amp; hold</div><time datetime="2026-01-01T00:00:00+00:00"></time></div></div>');
  assert.deepEqual(p, { id: "chan/7", at: "2026-01-01T00:00:00+00:00", text: "Buy SOL\nSL 140 & hold" });
});
