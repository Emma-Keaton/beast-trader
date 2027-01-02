import test, { after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { config } from "../src/config.js";
import { issueToken } from "../src/auth.js";
import { createApp } from "../src/app.js";
import { considerPick } from "../src/services/autoexec.js";
import { checkPrerequisites } from "../src/services/gate.js";
import { JOBS, jobReport, runJob } from "../src/services/jobs.js";
import { followed } from "../src/services/lab.js";
import { liveRisk } from "../src/services/executor.js";
import { liveArbitrageEnabled, liveExitsEnabled, liveTradingEnabled, syncSwitches } from "../src/services/switches.js";
import { setKillSwitch, syncSafety } from "../src/services/safety.js";
import { handleUpdate } from "../src/services/telegram.js";
import { everyRow, findRows, insertRow, insertRows, loadState, putSettings, saveState } from "../src/store.js";

const ADMIN = "tg:900001";
config.telegram.adminIds = ["900001"];
config.telegram.botToken = "";
const server = createApp().listen(0);
after(() => server.close());
const call = async (who, path, method = "GET", body, token = issueToken(who)) => {
  const r = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  return [r.status, await r.json()];
};
const user = async (settings = {}) => {
  const id = `tg:${Math.floor(Math.random() * 1e12) + 1e6}`;
  await putSettings(id, settings);
  return id;
};
const say = (id, text) => handleUpdate({ message: { message_id: Math.floor(Math.random() * 1e9), date: Date.now() / 1000, from: { id: Number(id.slice(3)) }, chat: { id: Number(id.slice(3)), type: "private" }, text } });

test("only the admin can reach the admin area, and only after a recent sign-in", async () => {
  const other = await user();
  for (const [method, path] of [["GET", "/admin/overview"], ["GET", "/admin/users"], ["GET", "/admin/trades"], ["GET", "/admin/decisions"], ["GET", "/admin/log"], ["POST", "/admin/safety"], ["POST", "/admin/jobs/poll"], ["POST", `/admin/users/${other}`], ["PUT", "/admin/strategies/dip"]]) {
    const [status, body] = await call(other, path, method, method === "GET" ? undefined : { action: "stop", on: false });
    assert.deepEqual([status, body], [404, { error: "not found" }], path);
  }
  // A browser id that looks like the admin's is not a Telegram sign-in.
  assert.equal((await call("900001xxxxxxxxxxxxxx", "/admin/overview"))[0], 404);
  const old = jwt.sign({ sub: ADMIN, typ: "device-session", iat: Math.floor(Date.now() / 1000) - 2 * 86_400 }, config.jwtSecret, { expiresIn: "30d" });
  assert.equal((await call(ADMIN, "/admin/overview", "GET", undefined, old))[0], 401);
  assert.equal((await syncSafety()).halted, false, "nothing above changed anything");
  assert.equal((await call(ADMIN, "/capabilities"))[1].admin, true);
  assert.equal((await call(other, "/capabilities"))[1].admin, false);
});

test("the overview and lists never carry a key or a wallet", async () => {
  const id = await user({ exchanges: { binance: { apiKey: "SECRET-A", apiSecret: "SECRET-B" } }, trading_wallet: { solana: { id: "SECRET-C", address: "SECRET-D" } } });
  await insertRow("orders", { device_id: id, symbol: "SOL", side: "BUY", mode: "paper", status: "filled_paper", notional_usd: 20 });
  for (const path of ["/admin/overview", "/admin/users", "/admin/trades", "/admin/decisions", "/admin/log"]) {
    const [status, body] = await call(ADMIN, path);
    assert.equal(status, 200, path);
    assert.doesNotMatch(JSON.stringify(body), /SECRET/, path);
  }
  const me = (await call(ADMIN, "/admin/users"))[1].find((u) => u.id === id);
  assert.deepEqual([me.exchanges, me.open_paper], [["binance"], 1]);
});

test("stopping new trades keeps stop losses working; stopping everything does not", async () => {
  const gate = async (intent, side) => (await checkPrerequisites({ deviceId: "x", symbol: "SOL/USDT", side, notionalUsd: 10, intent })).failures.some((f) => f.name === "kill_switch");
  try {
    assert.equal((await call(ADMIN, "/admin/safety", "POST", { action: "stop" }))[0], 200);
    let s = await syncSafety();
    assert.deepEqual([s.halted, s.exitsHalted], [true, false]);
    assert.deepEqual([await gate("live", "buy"), await gate("paper", "buy"), await gate("live", "sell")], [true, true, false]);
    await call(ADMIN, "/admin/safety", "POST", { action: "stop_all" });
    s = await syncSafety();
    assert.equal(s.exitsHalted, true);
    assert.equal(await gate("live", "sell"), true);
    assert.equal((await call(ADMIN, "/admin/safety", "POST", { action: "constructor" }))[0], 400);
    await call(ADMIN, "/admin/safety", "POST", { action: "resume" });
    s = await syncSafety();
    assert.deepEqual([s.halted, s.exitsHalted], [false, false]);
  } finally {
    await setKillSwitch(false, "test");
  }
  const log = (await call(ADMIN, "/admin/log"))[1].map((r) => r.action);
  for (const a of ["safety:stop", "safety:stop_all", "safety:resume"]) assert.ok(log.includes(a), a);
});

test("the bot's /kill all also stops sales, /kill on does not, and /id tells people their id", async () => {
  try {
    assert.match((await say(ADMIN, "/kill on")).text, /Stop losses and targets still work/);
    assert.equal((await syncSafety()).exitsHalted, false);
    assert.match((await say(ADMIN, "/kill all")).text, /selling included/);
    assert.equal((await syncSafety()).exitsHalted, true);
  } finally {
    await say(ADMIN, "/kill off");
  }
  assert.equal((await syncSafety()).halted, false);
  const other = await user();
  assert.match((await say(other, "/id")).text, new RegExp(other.slice(3)));
  assert.match((await say(other, "/kill on")).text, /Only an admin/);
});

test("a blocked user is shut out of the app and the bot, and can be let back in", async () => {
  const id = await user();
  assert.equal((await call(id, "/settings"))[0], 200);
  assert.equal((await call(ADMIN, `/admin/users/${id}`, "POST", { action: "block" }))[0], 200);
  assert.equal((await call(id, "/settings"))[0], 403);
  assert.match((await say(id, "/status")).text, /blocked/);
  await call(ADMIN, `/admin/users/${id}`, "POST", { action: "unblock" });
  assert.equal((await call(id, "/settings"))[0], 200);
  assert.equal((await call(ADMIN, `/admin/users/${ADMIN}`, "POST", { action: "block" }))[0], 400);
  assert.equal((await call(ADMIN, "/admin/users/tg:1", "POST", { action: "block" }))[0], 404);
});

test("the admin can move somebody to practice but never to real money", async () => {
  const id = await user({ trading_mode: "live", max_order_usd: 40 });
  assert.equal((await call(ADMIN, `/admin/users/${id}`, "POST", { action: "live" }))[0], 400);
  await call(ADMIN, `/admin/users/${id}`, "POST", { action: "practice" });
  await call(ADMIN, `/admin/users/${id}`, "POST", { action: "autopilot_off" });
  const [row] = await findRows("device_settings", { device_id: id });
  assert.deepEqual([row.settings.trading_mode, row.settings.autopilot, row.settings.max_order_usd], ["paper", false, 40]);
});

test("jobs keep their last result, count failures, and can be paused", async (t) => {
  const real = JOBS.dex;
  t.after(() => (JOBS.dex = real));
  const state = async () => (await jobReport()).find((j) => j.name === "dex");
  JOBS.dex = async () => ({ stored: 3 });
  await runJob("dex");
  assert.deepEqual([(await state()).ok, (await state()).result], [true, { stored: 3 }]);
  JOBS.dex = async () => { throw new Error("source is down"); };
  for (let i = 0; i < 2; i++) await assert.rejects(runJob("dex"));
  assert.deepEqual([(await state()).ok, (await state()).fails, (await state()).error], [false, 2, "source is down"]);
  JOBS.dex = async () => ({ part: { error: true } });
  await runJob("dex");
  assert.equal((await state()).fails, 3, "a job that hides a failed part still counts as failed");

  await call(ADMIN, "/admin/jobs/dex", "POST", { action: "pause" });
  JOBS.dex = async () => ({ stored: 1 });
  assert.match((await runJob("dex")).skipped, /paused/);
  assert.deepEqual((await call(ADMIN, "/admin/jobs/dex", "POST", { action: "run" }))[1].result, { stored: 1 }, "run now works while paused");
  await call(ADMIN, "/admin/jobs/dex", "POST", { action: "resume" });
  assert.equal((await state()).paused, false);
  assert.equal((await call(ADMIN, "/admin/jobs/positions", "POST", { action: "pause" }))[0], 400, "stop losses cannot be paused by accident");

  await saveState("job:dex", { ...(await loadState("job:dex")), at: new Date(Date.now() - 2 * 3600_000).toISOString() });
  assert.equal((await state()).late, true);
});

test("a strategy switched off for everyone is copied by no one", async () => {
  await call(ADMIN, "/admin/strategies/nope", "PUT", { on: false }).then(([s]) => assert.equal(s, 404));
  const { STRATEGY_IDS } = await import("../src/ml/lab/strategies.js");
  await call(ADMIN, `/admin/strategies/${STRATEGY_IDS[0]}`, "PUT", { on: false });
  assert.ok(!(await followed({})).some((s) => s.id === STRATEGY_IDS[0]));
  const id = await user();
  assert.equal((await call(id, "/strategies"))[1].strategies.find((s) => s.id === STRATEGY_IDS[0]).paused, true);
  await call(ADMIN, `/admin/strategies/${STRATEGY_IDS[0]}`, "PUT", { on: true });
  assert.deepEqual(await loadState("strategies_off"), []);
});

test("an open real trade counts toward the limits however many refused orders came after it", async () => {
  const id = await user();
  await insertRow("orders", { device_id: id, mode: "live", status: "filled_live", side: "BUY", notional_usd: 70, created_at: "2020-01-01T00:00:00Z" });
  await insertRow("orders", { device_id: id, mode: "live", status: "settled", pnl_usd: -9, settled_at: new Date().toISOString() });
  await insertRow("orders", { device_id: id, mode: "live", status: "settled", pnl_usd: -50, settled_at: "2020-01-01T00:00:00Z" });
  await insertRows("orders", Array.from({ length: 1200 }, () => ({ device_id: id, mode: "live", status: "blocked", notional_usd: 5 })));
  assert.deepEqual(await liveRisk(id), { exposureUsd: 70, realisedLossTodayUsd: -9 });
  assert.equal((await everyRow("orders", { device_id: id, status: "blocked" })).length, 1200);
  const trades = (await call(id, "/trades"))[1];
  assert.ok(trades.some((o) => o.status === "filled_live"), "an old open trade is still listed");
});

test("a declined trade is not offered again, and declining twice is refused", async () => {
  const id = await user({ trading_mode: "live" });
  const pick = { id: crypto.randomUUID(), symbol: "SOL", chain: "cex", strategy: "dip", entry_price: 150, stop_loss: 140, take_profit: 170, probability: 0.7 };
  const p = await insertRow("proposals", { id: `prop_${crypto.randomUUID()}`, device_id: id, symbol: "SOL", chain: "binance", status: "pending_signature", expires_at: new Date(Date.now() + 60_000).toISOString(), plan: { lab_trade_id: pick.id } });
  assert.equal((await call(await user(), `/proposals/${p.id}/decline`, "POST"))[0], 404);
  assert.equal((await call(id, `/proposals/${p.id}/decline`, "POST"))[0], 200);
  assert.equal((await call(id, `/proposals/${p.id}/decline`, "POST"))[0], 409);
  const { STRATEGY_IDS } = await import("../src/ml/lab/strategies.js");
  const [env, before] = [process.env.LIVE_TRADING_ENABLED, await loadState("real_money")];
  delete process.env.LIVE_TRADING_ENABLED;
  await saveState("real_money", { trading: true });
  await syncSwitches();
  const d = await considerPick({ deviceId: id, pick: { ...pick, strategy: STRATEGY_IDS[0] }, settings: { trading_mode: "live" }, snapshotFn: async () => ({ symbol: "SOL", chain: "binance", price_usd: 150, source: "binance" }) });
  if (env !== undefined) process.env.LIVE_TRADING_ENABLED = env;
  await saveState("real_money", before ?? {});
  await syncSwitches();
  assert.deepEqual(d.reasons, ["you already said no to this trade"]);
});

test("odd input is refused before it reaches the market or the database", async () => {
  const id = await user();
  assert.equal((await call(id, "/trades/execute", "POST", { symbol: "SOL", signal: "buy" }))[0], 400, "buy must never turn into a sale");
  assert.equal((await call(id, "/trades/execute", "POST", { symbol: { a: 1 }, signal: "LONG" }))[0], 400);
  assert.equal((await call(id, "/watchlist", "POST", { symbol: "SOL", name: { x: 1 } }))[0], 400);
  assert.equal((await call(id, "/watchlist", "POST", { symbol: "S".repeat(31) }))[0], 400);
  assert.equal((await call(id, "/research", "POST", { symbol: 5 }))[0], 400);
  await insertRows("watchlist", Array.from({ length: 100 }, (_, i) => ({ device_id: id, symbol: `C${i}`, chain: "base" })));
  assert.equal((await call(id, "/watchlist", "POST", { symbol: "MORE", chain: "base" }))[0], 400);
  assert.equal((await call(id, "/watchlist/NOTHERE", "DELETE"))[1].removed, false);
});

test("the admin opens and closes real money for everyone, and nobody's own choice changes", async () => {
  const env = { LIVE_TRADING_ENABLED: process.env.LIVE_TRADING_ENABLED, LIVE_ARBITRAGE_ENABLED: process.env.LIVE_ARBITRAGE_ENABLED };
  for (const k of Object.keys(env)) delete process.env[k];
  const before = await loadState("real_money");
  await saveState("real_money", {});
  const other = await user();
  const put = (who, name, body) => call(who, `/admin/real-money/${name}`, "PUT", body).then(([s]) => s);
  const seen = async () => (await call(other, "/live/readiness"))[1];
  try {
    await syncSwitches();
    assert.equal(await put(other, "trading", { on: true, confirm: true }), 404);
    assert.equal(await put(ADMIN, "trading", { on: true }), 400, "opening needs a yes");
    assert.equal(await put(ADMIN, "trading", { on: "true", confirm: true }), 400);
    assert.equal(await put(ADMIN, "constructor", { on: true, confirm: true }), 404);
    assert.equal(await put(ADMIN, "arbitrage", { on: true, confirm: true }), 409, "trading comes first");
    assert.equal((await seen()).open, false);
    assert.equal(liveExitsEnabled(), false, "nothing was ever bought");

    assert.equal(await put(ADMIN, "trading", { on: true, confirm: true }), 200);
    assert.equal(await put(ADMIN, "arbitrage", { on: true, confirm: true }), 200);
    assert.deepEqual([(await seen()).open, (await seen()).real_arbitrage.open, (await seen()).real_arbitrage.on], [true, true, false]);
    assert.equal((await call(other, "/capabilities"))[1].trading_mode, "paper", "nobody is moved to real money");
    assert.equal((await call(ADMIN, "/admin/overview"))[1].real_money.trading.on, true);

    assert.equal(await put(ADMIN, "trading", { on: false }), 200);
    assert.deepEqual([liveTradingEnabled(), liveArbitrageEnabled(), liveExitsEnabled()], [false, false, true], "stop losses go on working");
    assert.equal(await put(ADMIN, "trading", { on: true, confirm: true }), 200);
    assert.equal(liveArbitrageEnabled(), false, "arbitrage does not come back by itself");

    // Another server instance changed it: an order reads it again first.
    await saveState("real_money", { trading: false });
    await syncSafety();
    assert.equal(liveTradingEnabled(), false);
    const picked = await considerPick({ deviceId: other, pick: { symbol: "SOL", chain: "cex" }, settings: { trading_mode: "live", trade_authority: "auto" } });
    assert.match(picked.reasons[0], /closed for the whole app/);

    process.env.LIVE_TRADING_ENABLED = "false";
    assert.equal(await put(ADMIN, "trading", { on: true, confirm: true }), 409, "the server setting wins");
    assert.ok((await findRows("admin_log", {}, { limit: 20 })).some((r) => r.action === "real_money:open" && r.target === "arbitrage"));
  } finally {
    for (const [k, v] of Object.entries(env)) v === undefined ? delete process.env[k] : (process.env[k] = v);
    await saveState("real_money", before ?? {});
    await syncSwitches();
  }
});
