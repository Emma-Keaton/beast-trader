import test, { after } from "node:test";
import assert from "node:assert/strict";
import { config } from "../src/config.js";
import { issueToken } from "../src/auth.js";
import { createApp } from "../src/app.js";
import { considerPick } from "../src/services/autoexec.js";
import { executeOrder, planOrder, settleOrder } from "../src/services/executor.js";
import { practiceRecord } from "../src/services/practice.js";
import { practiceAccount, practiceCash, restartPractice } from "../src/services/practiceAccount.js";
import { STRATEGY_IDS } from "../src/ml/lab/strategies.js";
import { buildProposal, confirmProposal } from "../src/services/assisted.js";
import { portfolio } from "../src/services/portfolio.js";
import { findRows, getSettings, insertRow, putSettings } from "../src/store.js";

config.telegram.botToken = "";
const server = createApp().listen(0);
after(() => server.close());
let n = 0;
const user = async (settings = {}) => {
  const id = `tg:7${Date.now()}${n++}`;
  await putSettings(id, settings);
  return id;
};
const plan = (over = {}) => ({ symbol: "SOL", chain: "binance", venue: "cex", side: "BUY", qty: 1, notional_usd: 100, limit_price: 100, stop_loss: 95, take_profit: 120, mode: "paper", ...over });
const call = async (who, path, method = "GET", body) => {
  const r = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, { method, headers: { Authorization: `Bearer ${issueToken(who)}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  return [r.status, await r.json()];
};

test("the balance follows open and finished trades, after costs", async () => {
  const id = await user();
  const at = (price) => practiceAccount(id, { priceOf: async () => price });
  assert.deepEqual([(await at(100)).value_usd, (await at(100)).cash_usd], [1000, 1000], "everybody starts with $1,000");
  const o = await executeOrder(id, plan());
  let a = await at(110);
  assert.equal(a.cash_usd, 900);
  assert.equal(a.open[0].pnl_usd, 9.7, "10% up, less 0.3% in costs");
  assert.deepEqual([a.value_usd, a.in_trades_usd, a.result_usd, a.result_pct], [1009.7, 109.7, 9.7, 0.0097]);
  await settleOrder(o, 110, { cost: 0.003 });
  a = await at(50);
  assert.deepEqual([a.value_usd, a.cash_usd, a.open_usd, a.finished_usd, a.won], [1009.7, 1009.7, 0, 9.7, 1], "a finished trade no longer moves");
});

test("a coin with no price counts at what was paid", async () => {
  const id = await user();
  await executeOrder(id, plan());
  const a = await practiceAccount(id, { priceOf: async () => { throw new Error("offline"); } });
  assert.deepEqual([a.value_usd, a.unpriced, a.open.length], [1000, 1, 0]);
});

test("practice money runs out", async () => {
  const id = await user({ practice: { start_usd: 150, since: "2020-01-01T00:00:00.000Z" }, risk_limits: { maxOrderUsd: 100 } });
  const small = { notional_usd: 30, qty: 0.3 };
  for (const symbol of ["SOL", "AVAX", "XRP", "DOT"]) assert.equal((await executeOrder(id, plan({ symbol, ...small }))).status, "filled_paper");
  await insertRow("orders", { device_id: id, ...plan({ symbol: "LINK", notional_usd: 10 }), status: "filled_paper", filled_price: 100 });
  const second = await executeOrder(id, plan({ symbol: "ETH", ...small }));
  assert.deepEqual([second.status, second.notional_usd, second.qty], ["filled_paper", 20, 0.2], "the last one uses what is left");
  const third = await executeOrder(id, plan({ symbol: "BTC" }));
  assert.equal(third.status, "blocked");
  assert.match(third.note, /all your practice money/);
  assert.equal(await practiceCash(id), 0);
  const d = await considerPick({
    deviceId: id, settings: { ...(await getSettings(id)), risk_level: 90 }, snapshotFn: async () => ({ symbol: "ADA", chain: "binance", price_usd: 1, source: "binance" }),
    pick: { id: "p1", symbol: "ADA", chain: "cex", strategy: STRATEGY_IDS[0], entry_price: 1, stop_loss: 0.9, take_profit: 1.2, probability: 0.9 },
  });
  assert.deepEqual(d.reasons, ["all your practice money is in open trades"]);
});

test("trade size grows with the balance, except on-chain and past a limit the person set", () => {
  const size = (settings, source = "binance") => planOrder({ symbol: "SOL", price_usd: 10, source }, { signal: "LONG", confidence: 1 }, { max_order_usd: 100, trading_mode: "paper", ...settings }).notional_usd;
  assert.equal(size({}), 100);
  assert.equal(size({ practice: { start_usd: 10_000 } }), 1000);
  assert.equal(size({ practice: { start_usd: 100 } }), 20, "a small balance is not spent in one trade");
  assert.equal(size({ practice: { start_usd: 10_000 } }, "dexscreener"), 100);
  assert.equal(size({ practice: { start_usd: 10_000 }, own_max_order_usd: 50, max_order_usd: 50 }), 50);
  assert.equal(size({ practice: { start_usd: 10_000 }, trading_mode: "live" }), 100, "practice never changes a real trade");
});

test("starting again ends open trades, keeps the record, and is all or nothing", async (t) => {
  // A fast server does all of this within one moment.
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const id = await user({ max_daily_loss_usd: 7 });
  await executeOrder(id, plan({ strategy: STRATEGY_IDS[0] }));
  await executeOrder(id, plan({ symbol: "ETH" }));
  assert.match(await restartPractice(id, 500, { priceOf: async (o) => (o.symbol === "ETH" ? null : 90) }), /ETH/);
  assert.equal((await findRows("orders", { device_id: id, status: "filled_paper" })).length, 2, "nothing was sold");
  assert.equal(await restartPractice(id, 500, { priceOf: async () => 90 }), null);
  const a = await practiceAccount(id, { priceOf: async () => 90 });
  assert.deepEqual([a.start_usd, a.value_usd, a.result_usd, a.finished, a.open.length], [500, 500, 0, 0, 0]);
  assert.equal((await practiceRecord(id)).trades, 1, "a loss can't be wiped before unlocking real money");
  assert.equal((await getSettings(id)).max_daily_loss_usd, 7);
});

test("the balance route checks the amount and the person", async () => {
  const id = await user();
  for (const start_usd of [99, 100_001, "500", null]) assert.equal((await call(id, "/practice", "PUT", { start_usd }))[0], 400, String(start_usd));
  const other = await user();
  const [status, a] = await call(other, "/practice", "PUT", { start_usd: 2500 });
  assert.deepEqual([status, a.value_usd], [200, 2500]);
  assert.equal((await call(id, "/portfolio"))[1].value_usd, 1000, "only their own");
  const live = await user({ trading_mode: "live" });
  assert.equal((await call(other, "/trades/execute", "POST", { symbol: "SOL", signal: "LONG", amount_usd: 1, mode: "paper" }))[0], 400);
  // A practice tap on a screen that is out of date must never become a real order.
  for (const [who, mode] of [[live, "paper"], [other, "live"]]) {
    const [s, r] = await call(who, "/trades/execute", "POST", { symbol: "SOL", signal: "LONG", amount_usd: 50, mode });
    assert.ok(s === 409 && /nothing was placed/.test(r.error) || s === 404, r.error);
  }
  assert.equal((await findRows("orders", { device_id: live })).length, 0);
});

test("practice follows the limits real money has", async () => {
  const id = await user();
  const buy = (symbol, usd = 100, who = id) => executeOrder(who, plan({ symbol, notional_usd: usd, qty: usd / 100, model_basis: "manual" }), { confirmedByUser: true });
  assert.match((await buy("SOL", 101)).note, /your trading rules allow \$100/);
  for (const s of ["SOL", "ETH", "ADA", "XRP", "DOT"]) assert.equal((await buy(s)).status, "filled_paper");
  assert.match((await buy("LINK")).note, /in open trades, and your trading rules allow \$500/);
  assert.deepEqual((await portfolio(id, { priceOf: async () => 100 })).max_trade_usd, { cex: 0, dex: 0 });

  const loser = await user();
  await settleOrder(await buy("SOL", 100, loser), 40);
  assert.match((await buy("ETH", 100, loser)).note, /lost \$60.20 today/);
  await restartPractice(loser, 10_000);
  assert.equal((await buy("ETH", 1000, loser)).status, "filled_paper", "a fresh start, with limits that grew with the balance");
});

test("practice sells only what it holds, and a trade placed by hand has no time limit", async () => {
  const id = await user();
  assert.match((await executeOrder(id, plan({ side: "SELL" }))).note, /holds none/);
  const o = await executeOrder(id, plan({ model_basis: "manual" }), { confirmedByUser: true });
  assert.equal(o.due_at, null);
  const sold = await executeOrder(id, plan({ side: "SELL", limit_price: 110 }), { confirmedByUser: true });
  assert.deepEqual([sold.id, sold.status, sold.pnl_usd], [o.id, "settled", 9.7]);
});

test("practice refuses the on-chain coins real money would", async () => {
  const id = await user();
  const dex = (over, risks = []) => executeOrder(id, plan({ venue: "dex", chain: "base", token_mint: "0x532f27101965dd16442E59d40670FaF5eBB142E4", ...over }), { confirmedByUser: true, checkToken: async () => risks });
  assert.match((await dex({}, ["it cannot be sold again"])).note, /safety check failed/);
  assert.match((await dex({ chain: "nowhere" })).note, /not a supported/);
  assert.equal((await dex({})).status, "filled_paper");
});

test("practice can ask first, and a suggestion never crosses between practice and real money", async () => {
  const id = await user({ practice_authority: "approve", trade_authority: "auto" });
  assert.match((await executeOrder(id, plan())).note, /nobody confirmed/);
  const pick = { id: "p2", symbol: "ADA", chain: "cex", strategy: STRATEGY_IDS[0], entry_price: 1, stop_loss: 0.9, take_profit: 1.2, probability: 0.6 };
  const snapshotFn = async () => ({ symbol: "ADA", chain: "binance", price_usd: 1, source: "binance" });
  const consider = async () => considerPick({ deviceId: id, settings: await getSettings(id), pick, snapshotFn });
  assert.equal((await consider()).action, "proposed");
  assert.match((await consider()).reasons[0], /already waiting/);
  const [, list] = await call(id, "/proposals");
  assert.deepEqual([list.proposals.length, list.proposals[0].mode, list.asks], [1, "paper", true]);
  const { order } = await confirmProposal(id, list.proposals[0].id, { snapshotFn });
  assert.deepEqual([order.status, order.mode], ["filled_paper", "paper"]);

  const p = await insertRow("proposals", buildProposal({ ...plan(), device_id: id }));
  await putSettings(id, { ...(await getSettings(id)), trading_mode: "live" });
  assert.match((await confirmProposal(id, p.id, { snapshotFn: async () => ({ price_usd: 100 }) })).error, /practice money, and you have switched/);
  assert.equal((await findRows("orders", { device_id: id, mode: "live" })).length, 0);
});

test("real money is shown in the same shape, and says when a balance can't be read", async () => {
  const id = await user({ trading_mode: "live", practice: { start_usd: 5000 } });
  await executeOrder(id, plan());
  await insertRow("orders", { device_id: id, ...plan({ mode: "live" }), status: "filled_live", filled_price: 100 });
  const see = (all) => portfolio(id, { priceOf: async () => 110, fundsOf: async () => ({ connected: true, unread: [], ...all }) });
  const a = await see({ total_usd: 150, free_usd: 40, free: { cex: 40 } });
  assert.deepEqual([a.mode, a.value_usd, a.cash_usd, a.open_usd, a.open.length, a.start_usd], ["live", 150, 40, 9.7, 1, null], "practice trades are left out, and a held coin is counted once");
  assert.equal(a.max_trade_usd.cex, 15, "a tenth of the money");
  const blind = await see({ total_usd: null, free_usd: null, unread: ["OKX"], free: { cex: null } });
  assert.deepEqual([blind.value_usd, blind.cash_usd, blind.open_usd, blind.connected, blind.unread], [null, null, 9.7, true, ["OKX"]]);
  // Arbitrage buys on one exchange and sells on another, so both hold money.
  await insertRow("orders", { device_id: id, symbol: "TAO", chain: "cex", venue: "arb", side: "BUY", mode: "live", status: "settled", qty: 1, notional_usd: 50, filled_price: 1, pnl_usd: 0.4, pnl_pct: 0.008, settled_at: new Date().toISOString() });
  const both = await see({ total_usd: 210, free_usd: 100, free: { cex: 40 } });
  assert.deepEqual([both.cash_usd, both.value_usd, both.finished_usd, both.arbitrage, both.max_trade_usd.cex], [100, 210, 0.4, { trades: 1, usd: 0.4 }, 21]);
});
