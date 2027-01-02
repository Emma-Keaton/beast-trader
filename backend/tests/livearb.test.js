import test, { after, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { config } from "../src/config.js";
import { liveArbitrageEnabled } from "../src/services/executor.js";
import { commonAmount } from "../src/services/exchange.js";
import { forget } from "../src/services/lab.js";
import { resumeArbitrage, tradeGap } from "../src/services/livearb.js";
import { invite, rich } from "./helpers.js";
import { encryptSecret, findRows, getSettings, insertRow, putSettings, updateWhere } from "../src/store.js";

config.telegram.botToken = "";
const DAY = 86_400_000;
const on = () => Object.assign(process.env, { LIVE_TRADING_ENABLED: "true", LIVE_ARBITRAGE_ENABLED: "true" });
const off = () => { process.env.LIVE_TRADING_ENABLED = "false"; delete process.env.LIVE_ARBITRAGE_ENABLED; };
let version;
let n = 0;
const trade = { id: "00000000-0000-4000-8000-000000000001", strategy: "arb_gap", symbol: "GAPB", token_mint: "gap:GAPB", evidence: { route: { buy: "okx", sell: "kucoin" } } };
const book = (bid, ask) => ({ bids: [[bid, 1e6]], asks: [[ask, 1e6]] });

async function person(extra = {}) {
  const id = `real-arb-${++n}-${Date.now()}`;
  const key = () => ({ apiKey: encryptSecret("k", id), apiSecret: encryptSecret("s", id) });
  await putSettings(id, { trading_mode: "live", trade_authority: "auto", real_arbitrage: true, risk_level: 50, exchanges: { okx: key(), kucoin: key() }, arb: { total_usd: 1000, symbol: "GAPB", home: "kucoin", away: "okx", stock: { kucoin: 500, okx: 0 }, paid_usd: 500 }, ...extra });
  return invite(id);
}
/** A pretend pair of exchanges. `fill(order)` says what each order does. */
function market({ fill = (o) => ({ status: "filled", filled: o.amount, price: o.price }), usdt = 500, coins = 500, books = { okx: book(0.99, 1), kucoin: book(1.02, 1.03) }, fills = { ok: true, amount: 0 } } = {}) {
  const sent = [];
  return {
    sent, fundsOf: rich(),
    fetchBalance: async (_d, v) => ({ ok: true, balances: v === "okx" ? [{ asset: "USDT", free: usdt }] : [{ asset: "GAPB", free: coins }] }),
    placeOrder: async (_d, venue, o, opts) => { sent.push({ venue, ...o, max: opts.maxSlippage }); return { ok: true, ...fill({ venue, ...o }, sent.length) }; },
    fetchFills: async () => fills,
    commonAmount: async (_s, amount) => Math.floor(amount * 100) / 100,
    orderBook: async (v) => books[v],
    pause: async () => {},
  };
}
const orders = (id) => findRows("orders", { device_id: id });

before(async () => {
  // A record good enough to be proven: 80 small, steady wins over weeks.
  const [old] = await findRows("strategy_versions", { strategy: "arb_gap", status: "active" }, { limit: 1 });
  version = old ?? (await insertRow("strategy_versions", { strategy: "arb_gap", status: "active", source: "built", params: {}, model: null, threshold: 0, backtest: { returns: [] } }));
  for (let i = 0; i < 80; i++) {
    const at = new Date(Date.now() - (30 - i / 4) * DAY).toISOString();
    await insertRow("lab_trades", { strategy: "arb_gap", version_id: version.id, symbol: "PROOF", chain: "cex", venue: "arb", entry_price: 1, status: "settled", return_pct: i % 9 ? 0.002 + (i % 5) / 5000 : -0.001, bar_at: at, opened_at: at, settled_at: at, due_at: at });
  }
  forget();
});
beforeEach(on);
after(async () => {
  off();
  await updateWhere("lab_trades", { symbol: "PROOF" }, { version_id: "gone", strategy: "gone" });
  forget();
});

test("it takes both flags, and the word true", () => {
  assert.equal(liveArbitrageEnabled(), true);
  process.env.LIVE_ARBITRAGE_ENABLED = "yes";
  assert.equal(liveArbitrageEnabled(), false);
  delete process.env.LIVE_ARBITRAGE_ENABLED;
  assert.equal(liveArbitrageEnabled(), false, "off when it was never set");
  Object.assign(process.env, { LIVE_TRADING_ENABLED: "false", LIVE_ARBITRAGE_ENABLED: "true" });
  assert.equal(liveArbitrageEnabled(), false);
});

test("without the flag or the person's own yes, nothing is sent", async () => {
  const ex = market();
  const id = await person();
  off();
  assert.equal(await tradeGap(id, trade, ex), null);
  on();
  for (const s of [{ real_arbitrage: false }, { trading_mode: "paper" }, { trade_authority: "approve" }, { autopilot: false }, { strategies_off: ["arb_gap"] }]) {
    assert.equal(await tradeGap(await person(s), trade, ex), null, JSON.stringify(s));
  }
  assert.equal(ex.sent.length, 0);
});

test("both sides go out together for the same amount, and the result is after fees", async () => {
  const [id, ex] = [await person(), market()];
  const r = await tradeGap(id, trade, ex);
  assert.equal(r.action, "traded", r.reason);
  const [a, b] = ex.sent;
  assert.deepEqual([a.venue, a.side, b.venue, b.side, a.amount === b.amount], ["okx", "BUY", "kucoin", "SELL", true]);
  assert.notEqual(a.clientOrderId, b.clientOrderId);
  assert.ok(a.price * (1 + a.max) < b.price * (1 - b.max), "even the worst fill allowed still gains");
  const [o] = await orders(id);
  assert.deepEqual([o.status, o.mode, o.venue], ["settled", "live", "arb"]);
  assert.ok(Math.abs(Number(o.pnl_pct) - (0.02 - 0.001 - 0.00102)) < 1e-6, String(o.pnl_pct));
});

test("it stays inside the person's limits and balances", async () => {
  const size = async (m, s) => { const ex = market(m); await tradeGap(await person(s), trade, ex); return ex.sent[0]?.amount ?? 0; };
  assert.ok((await size({ usdt: 40 })) <= 40);
  assert.ok((await size({ coins: 30 })) <= 30);
  assert.ok((await size({}, { max_order_usd: 25 })) <= 25);
  assert.ok((await size({}, { arb: { total_usd: 60, symbol: "GAPB", stock: { kucoin: 500 } } })) <= 30, "half of what they chose");
  assert.ok((await size({}, { arb: { total_usd: 1000, symbol: "GAPB", stock: { kucoin: 20 } } })) <= 20, "the person's own coins are left alone");
  assert.equal(await size({}, { arb: { total_usd: 1000, symbol: "OTHER", stock: { kucoin: 500 } } }), 0);
  assert.equal(await size({ books: { okx: book(0.99, 1), kucoin: book(1.005, 1.01) } }), 0, "four fees and a margin have to fit in the gap");
  for (const m of [{ usdt: 3 }, { coins: 2 }, { books: { okx: book(0.99, 1), kucoin: book(1.001, 1.01) } }, { books: { okx: book(0.99, 1), kucoin: book(1.3, 1.31) } }]) assert.equal(await size(m), 0, JSON.stringify(m));
  // Coins another strategy bought are waiting for their own stop, so they are not for sale here.
  const id = await person();
  await insertRow("orders", { device_id: id, symbol: "GAPB", venue: "cex", chain: "binance", side: "BUY", mode: "live", status: "filled_live", qty: 495, notional_usd: 1, exchange_id: "kucoin", filled_price: 1 });
  const ex = market();
  assert.match((await tradeGap(id, trade, ex)).reason, /too little GAPB on KuCoin/);
  assert.equal(ex.sent.length, 0);
});

test("when only one side fills, the difference is traded back at once", async () => {
  for (const dead of ["SELL", "BUY"]) {
    const id = await person();
    const ex = market({ fill: (o, i) => (i <= 2 && o.side === dead ? { status: "unfilled", filled: 0 } : { status: "filled", filled: o.amount, price: o.price }) });
    const r = await tradeGap(id, trade, ex);
    assert.equal(r.action, "traded", r.reason);
    const fix = ex.sent[2];
    assert.deepEqual([fix.venue, fix.side], dead === "SELL" ? ["okx", "SELL"] : ["kucoin", "BUY"]);
    const [o] = await orders(id);
    assert.equal(o.status, "settled");
    assert.ok(Number(o.pnl_usd) < 0 && Number(o.pnl_usd) > -1, "it costs the fees");
  }
});

test("a difference that can't be put right, or an exchange that won't answer, stops it", async () => {
  const cases = [
    market({ fill: (o, i) => (i === 1 ? { status: "filled", filled: o.amount, price: o.price } : { status: "unfilled", filled: 0 }) }),
    market({ fill: (o) => (o.venue === "okx" ? { status: "unknown", ok: false } : { status: "filled", filled: o.amount, price: o.price }), fills: { ok: false, amount: 0 } }),
    market({ fill: (o) => (o.venue === "okx" ? { status: "unknown", ok: false } : { status: "unfilled", filled: 0 }) }),
  ];
  for (const ex of cases) {
    const id = await person();
    assert.equal((await tradeGap(id, trade, ex)).action, "stopped");
    const s = await getSettings(id);
    assert.equal(s.real_arbitrage, false);
    assert.ok(s.real_arbitrage_stopped.reason);
    const before = ex.sent.length;
    assert.equal(await tradeGap(id, trade, ex), null);
    assert.equal(ex.sent.length, before);
    await resumeArbitrage(id);
    assert.equal((await orders(id))[0].status, "closed_outside");
  }
});

test("a trade cut off halfway is found before another one starts", async () => {
  const [id, ex] = [await person(), market()];
  await insertRow("orders", { device_id: id, symbol: "GAPB", venue: "arb", side: "BUY", mode: "live", status: "submitting", qty: 1, notional_usd: 50 });
  assert.equal((await tradeGap(id, trade, ex)).action, "stopped");
  assert.equal(ex.sent.length, 0);
});

test("a strategy without a proven record may not use real money", async () => {
  const mine = await findRows("lab_trades", { symbol: "PROOF" }, { limit: 100 });
  await updateWhere("lab_trades", { symbol: "PROOF" }, { status: "open" });
  forget();
  const [id, ex] = [await person(), market()];
  const r = await tradeGap(id, trade, ex);
  assert.equal(r.action, "refused");
  assert.match(r.reason, /still proving itself/);
  assert.equal(ex.sent.length, 0);
  assert.equal(mine.length, 80);
  await updateWhere("lab_trades", { symbol: "PROOF" }, { status: "settled" });
  forget();
});

test("the amount fits the steps of both exchanges", async () => {
  const step = (s) => ({ amountToPrecision: (_x, a) => String(Math.floor(a / s + 1e-9) * s) });
  assert.equal(await commonAmount("GAPB", 47, ["a", "b"], [step(5), step(3)]), 45);
  assert.equal(await commonAmount("GAPB", 2, ["a", "b"], [step(5), step(3)]), 0);
});
