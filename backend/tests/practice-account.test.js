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
import { findRows, getSettings, putSettings } from "../src/store.js";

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

test("a falling price for a short is a gain, and a coin with no price counts at what was paid", async () => {
  const id = await user();
  await executeOrder(id, plan({ side: "SELL" }));
  assert.equal((await practiceAccount(id, { priceOf: async () => 90 })).open_usd, 9.7);
  const a = await practiceAccount(id, { priceOf: async () => { throw new Error("offline"); } });
  assert.deepEqual([a.value_usd, a.unpriced, a.open.length], [1000, 1, 0]);
});

test("practice money runs out", async () => {
  const id = await user({ practice: { start_usd: 150, since: "2020-01-01T00:00:00.000Z" } });
  await executeOrder(id, plan());
  const second = await executeOrder(id, plan({ symbol: "ETH" }));
  assert.deepEqual([second.status, second.notional_usd, second.qty], ["filled_paper", 50, 0.5], "the last one uses what is left");
  const third = await executeOrder(id, plan({ symbol: "BTC" }));
  assert.equal(third.status, "blocked");
  assert.match(third.note, /all your practice money/);
  assert.equal(await practiceCash(id), 0);
  const d = await considerPick({
    deviceId: id, settings: await getSettings(id), snapshotFn: async () => ({ symbol: "ADA", chain: "binance", price_usd: 1, source: "binance" }),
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

test("starting again ends open trades, keeps the record, and is all or nothing", async () => {
  const id = await user({ max_daily_loss_usd: 7 });
  await executeOrder(id, plan({ strategy: STRATEGY_IDS[0] }));
  await executeOrder(id, plan({ symbol: "ETH" }));
  assert.match(await restartPractice(id, 500, { priceOf: async (o) => (o.symbol === "ETH" ? null : 90) }), /ETH/);
  assert.equal((await findRows("orders", { device_id: id, status: "filled_paper" })).length, 2, "nothing was sold");
  assert.equal(await restartPractice(id, 500, { priceOf: async () => 90 }), null);
  await new Promise((r) => setTimeout(r, 5));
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
  assert.equal((await call(id, "/practice"))[1].value_usd, 1000, "only their own");
  const live = await user({ trading_mode: "live" });
  assert.equal((await call(other, "/trades/execute", "POST", { symbol: "SOL", signal: "LONG", amount_usd: 1 }))[0], 400);
  assert.ok([400, 404].includes((await call(live, "/trades/execute", "POST", { symbol: "SOL", signal: "LONG", amount_usd: 50 }))[0]));
});
