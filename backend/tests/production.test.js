import test, { after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { config } from "../src/config.js";
import { issueToken, verifyInitData } from "../src/auth.js";
import { createApp } from "../src/app.js";
import { placeOrder, tradingPair } from "../src/services/exchange.js";
import { executeOrder, liveRisk } from "../src/services/executor.js";
import { checkPrerequisites } from "../src/services/gate.js";
import { setKillSwitch } from "../src/services/safety.js";
import { detectSpike, dexSpike, parsePrints, parseStableTransfers, parseTrendingPools } from "../src/services/marketflow.js";
import { runJob, JOBS } from "../src/services/jobs.js";
import { handleUpdate } from "../src/services/telegram.js";
import { activeDevices, encryptSecret, findRows, getSettings, insertRow, putSettings } from "../src/store.js";

config.cronSecret = "cron-secret-for-tests";
config.telegram.botToken = "123:test";
config.telegram.webhookSecret = "hook-secret-for-tests";
config.telegram.adminIds = ["1"];
const realFetch = globalThis.fetch;
const server = createApp().listen(0);
const base = `http://127.0.0.1:${server.address().port}`;
after(() => server.close());
const id = () => crypto.randomUUID().replace(/-/g, "");
const call = (path, { method = "GET", headers = {}, body } = {}) =>
  realFetch(base + path, { method, headers: { "content-type": "application/json", ...headers }, body: body && JSON.stringify(body) });

/** A stand-in for a CCXT client that records what it was asked to do. */
function fakeVenue(result = {}) {
  const calls = [];
  return {
    calls,
    market: () => ({ limits: { cost: { min: 5 } } }),
    amountToPrecision: (_s, a) => String(Math.floor(a * 1e4) / 1e4),
    priceToPrecision: (_s, p) => p.toFixed(2),
    createOrder: async (...args) => (calls.push(args), { id: "v1", filled: args[3], average: 150, ...result }),
  };
}
async function connected() {
  const d = id();
  await putSettings(d, { exchanges: { binance: { apiKey: encryptSecret("k", d), apiSecret: encryptSecret("s", d) } } });
  return d;
}
const live = (client) => ({ allowLive: true, breakerCanTrade: true, client });

test("SELL reaches the venue as a sell, with a real quantity and a bounded price", async () => {
  const d = await connected();
  const ex = fakeVenue();
  const r = await placeOrder(d, "binance", { symbol: "SOL", side: "SELL", amount: 0.5, price: 150, clientOrderId: "abc" }, live(ex));
  assert.equal(r.status, "filled");
  assert.deepEqual(ex.calls[0], ["SOL/USDT", "limit", "sell", 0.5, 149.55, { timeInForce: "IOC", clientOrderId: "abc" }]);
  const bad = await placeOrder(d, "binance", { symbol: "SOL", side: "LONG", amount: 1, price: 150 }, live(ex));
  assert.equal(bad.ok, false, "an unknown side must never default to buy");
  assert.equal(ex.calls.length, 1);
});

test("a timeout after sending is reported as unknown, not failed", async () => {
  const d = await connected();
  const ex = fakeVenue();
  ex.createOrder = async () => {
    throw new Error("request timeout");
  };
  assert.equal((await placeOrder(d, "binance", { symbol: "SOL", side: "BUY", amount: 1, price: 150 }, live(ex))).status, "unknown");
  assert.equal((await placeOrder(d, "binance", { symbol: "SOL", side: "BUY", amount: 1, price: 150 }, live(fakeVenue({ filled: 0 })))).status, "unfilled");
});

test("base symbols become pairs without being misread", () => {
  assert.equal(tradingPair("SOL"), "SOL/USDT");
  assert.equal(tradingPair("WBTC"), "WBTC/USDT");
  assert.equal(tradingPair("BTC"), "BTC/USDT");
  assert.equal(tradingPair("BTCUSDT"), "BTC/USDT");
  assert.equal(tradingPair("USDT"), null);
  assert.equal(tradingPair(""), null);
});

test("live orders are refused without consent, for DEX tokens, and past the caps", async () => {
  process.env.LIVE_TRADING_ENABLED = "true";
  try {
    const plan = { symbol: "SOL", side: "BUY", qty: 0.1, notional_usd: 15, limit_price: 150, mode: "live", venue: "cex", model_basis: "signal", confidence: 0.9 };
    const d = await connected();
    assert.match((await executeOrder(d, plan)).note, /nobody confirmed/);
    assert.match((await executeOrder(d, { ...plan, venue: "dex" }, { confirmedByUser: true })).note, /set up your trading wallet/);
    await insertRow("orders", { device_id: d, mode: "live", status: "filled_live", notional_usd: 495 });
    await insertRow("orders", { device_id: d, mode: "live", status: "settled", pnl_usd: -60, settled_at: new Date().toISOString() });
    const risk = await liveRisk(d);
    assert.deepEqual(risk, { exposureUsd: 495, realisedLossTodayUsd: -60 });
    const gate = await checkPrerequisites({ deviceId: d, symbol: "SOL/USDT", side: "buy", notionalUsd: 15, intent: "live", exchangeId: "binance", modelBasis: "signal", ...risk });
    const names = gate.failures.map((f) => f.name);
    for (const n of ["exposure_cap", "daily_loss_cap", "source_proven", "live_mode"]) assert.ok(names.includes(n), n);
  } finally {
    process.env.LIVE_TRADING_ENABLED = "false";
  }
});

test("the kill switch stops every order until it is lifted", async () => {
  const ask = () => checkPrerequisites({ deviceId: "x", symbol: "SOL/USDT", side: "buy", notionalUsd: 10, intent: "paper" });
  await setKillSwitch(true, "test");
  try {
    assert.ok((await ask()).failures.some((f) => f.name === "kill_switch"));
  } finally {
    await setKillSwitch(false, "test");
  }
  assert.equal((await ask()).allowed, true);
});

function initData(user, { token = "123:test", at = Date.now() } = {}) {
  const p = new URLSearchParams({ auth_date: String(Math.floor(at / 1000)), user: JSON.stringify(user) });
  const check = [...p].map(([k, v]) => `${k}=${v}`).sort().join("\n");
  const secret = crypto.createHmac("sha256", "WebAppData").update(token).digest();
  p.set("hash", crypto.createHmac("sha256", secret).update(check).digest("hex"));
  return p.toString();
}

test("Telegram sign-in accepts only Telegram's signature", () => {
  assert.equal(verifyInitData(initData({ id: 42 })).id, 42);
  assert.equal(verifyInitData(initData({ id: 42 }, { token: "999:other" })), null);
  assert.equal(verifyInitData(initData({ id: 42 }).replace("42", "43")), null);
  assert.equal(verifyInitData(initData({ id: 42 }, { at: Date.now() - 2 * 86_400_000 })), null);
});

test("nobody can claim a Telegram identity by naming it", async () => {
  for (const deviceId of ["tg:42", "2021169192", "2021169192202116919", "short"]) {
    assert.equal((await call("/api/auth/session", { method: "POST", headers: { "X-Device-ID": deviceId }, body: {} })).status, 400, deviceId);
    assert.equal((await call("/api/settings", { headers: { "X-Device-ID": deviceId } })).status, 401, deviceId);
  }
  config.production = true;
  try {
    assert.equal((await call("/api/settings", { headers: { "X-Device-ID": id() } })).status, 401, "bare header in production");
    // Telegram is the only way in, for sessions opened before that rule as well.
    assert.equal((await call("/api/auth/session", { method: "POST", headers: { "X-Device-ID": id() }, body: {} })).status, 403);
    assert.equal((await call("/api/settings", { headers: { Authorization: `Bearer ${issueToken(id())}` } })).status, 401);
    const r = await call("/api/auth/telegram", { method: "POST", body: { initData: initData({ id: 42 }) } });
    assert.equal(r.status, 200);
    // Opening the app without /start still registers them, and a second sign-in keeps what they saved.
    assert.ok((await activeDevices()).includes("tg:42"));
    await putSettings("tg:42", { max_order_usd: 33 });
    await call("/api/auth/telegram", { method: "POST", body: { initData: initData({ id: 42 }) } });
    assert.equal((await getSettings("tg:42")).max_order_usd, 33);
    assert.equal((await call("/api/settings", { headers: { Authorization: `Bearer ${(await r.json()).token}` } })).status, 200);
  } finally {
    config.production = false;
  }
});

test("machine endpoints need their secrets", async () => {
  assert.equal((await call("/api/cron/poll", { method: "POST" })).status, 401);
  assert.equal((await call("/api/cron/nope", { method: "POST", headers: { Authorization: "Bearer cron-secret-for-tests" } })).status, 404);
  assert.equal((await call("/api/telegram/webhook", { method: "POST", body: {} })).status, 401);
  assert.equal((await call("/api/telegram/webhook", { method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": "hook-secret-for-tests" }, body: {} })).status, 200);
});

test("every signal route answers, scoped to its owner", async (t) => {
  const s = async () => {
    const r = await call("/api/auth/session", { method: "POST", headers: { "X-Device-ID": id() }, body: {} });
    return { Authorization: `Bearer ${(await r.json()).token}` };
  };
  const [a, b] = [await s(), await s()];
  for (const p of ["/api/signal-sources", "/api/ai-signals", "/api/money-movements", "/api/trade-executions", "/api/user-preferences", "/api/risk", "/api/proposals", "/api/live/readiness"]) {
    assert.equal((await call(p, { headers: a })).status, 200, p);
  }
  const real = globalThis.fetch;
  t.after(() => (globalThis.fetch = real));
  globalThis.fetch = (url, init) => (String(url).startsWith("https://t.me/") ? Promise.resolve(new Response("<html></html>")) : real(url, init));
  assert.equal((await call("/api/signal-sources", { method: "POST", headers: a, body: { type: "website", value: "https://example.com/feed" } })).status, 400);
  const src = await (await call("/api/signal-sources", { method: "POST", headers: a, body: { type: "channel", value: "@some_channel" } })).json();
  assert.equal((await call(`/api/signal-sources/${src.id}`, { method: "PATCH", headers: b, body: { is_active: false } })).status, 404);
  assert.equal((await call(`/api/signal-sources/${src.id}`, { method: "PATCH", headers: a, body: { is_active: false } })).status, 200);
  const sig = await call("/api/ai-signals", { method: "POST", headers: a, body: { text: "Buy SOL entry 150 sl 140 tp 170" } });
  assert.equal(sig.status, 201);
  assert.equal((await call(`/api/ai-signals/${(await sig.json()).id}/execute`, { method: "POST", headers: b })).status, 404);
  assert.equal((await call("/api/user-preferences", { method: "PUT", headers: a, body: { max_position_usd: 1e9 } })).status, 400);
  assert.equal((await call("/api/nope", { headers: a })).status, 404);
});

test("the bot answers commands, reads pasted signals, and guards the kill switch", async () => {
  const msg = (text, from = 7) => ({ message: { message_id: Math.floor(Math.random() * 1e9), date: Date.now() / 1000, from: { id: from }, chat: { id: from, type: "private" }, text } });
  assert.match((await handleUpdate(msg("/start"))).text, /practice money/);
  assert.match((await handleUpdate(msg("/kill on", 7))).text, /Only an admin/);
  assert.match((await handleUpdate(msg("/mode live"))).text, /real money/);
  assert.match((await handleUpdate(msg("/constructor"))).text, /don't know/);
  const r = await handleUpdate(msg("Buy SOL entry 150 sl 140 tp 170 <b>"));
  assert.match(r.text, /BUY/);
  assert.match(r.reply_markup.inline_keyboard[0][0].callback_data, /^x:/);
  assert.equal((await findRows("orders", { device_id: "tg:7" })).length, 0, "pasting must not trade");
});

test("a job never overlaps itself, and frees its lease", async () => {
  let release;
  let runs = 0;
  JOBS.probe = () => (runs++, new Promise((r) => (release = r)));
  const first = runJob("probe");
  while (!release) await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(await runJob("probe"), { skipped: "already running" });
  release({ ok: 1 });
  assert.deepEqual(await first, { ok: 1 });
  release = null;
  const again = runJob("probe");
  while (!release) await new Promise((r) => setTimeout(r, 5));
  release({});
  await again;
  assert.equal(runs, 2);
  delete JOBS.probe;
});

test("market movements are classified correctly", () => {
  const [p] = parsePrints("SOL", [{ a: 1, p: "150", q: "1000", T: 1, m: true }, { a: 2, p: "150", q: "1", T: 1, m: false }]);
  assert.equal(p.side, "sell");
  assert.equal(p.amount_usd, 150_000);
  const k = (i, v, buy) => [i, "100", "0", "0", "101", "0", i + 1, String(v), 0, "0", String(buy)];
  const quiet = Array.from({ length: 30 }, (_, i) => k(i, 100 + (i % 5), 50));
  assert.equal(detectSpike("SOL", quiet), null);
  assert.equal(detectSpike("SOL", [...quiet, k(31, 5000, 4500)]).side, "buy");
  const pad = (a) => `0x${a.slice(2).padStart(64, "0")}`;
  const log = (from, to, usd) => ({ address: "0xdac17f958d2ee523a2206206994597c13d831ec7", topics: ["t", pad(from), pad(to)], data: `0x${BigInt(usd * 1e6).toString(16)}`, transactionHash: "0xh", logIndex: "0x1" });
  const [binance, okx, other] = ["0x28c6c06298d514db089934071355e5743bf21d60", "0x6cc5f688a315f3dc28a7781717a9a798a59fda7b", `0x${"1".repeat(40)}`];
  assert.equal(parseStableTransfers([log(other, binance, 2e6)])[0].side, "inflow");
  assert.equal(parseStableTransfers([log(okx, other, 2e6)])[0].side, "outflow");
  assert.equal(parseStableTransfers([log(other, binance, 10)]).length, 0);
});

test("GeckoTerminal pools are read, thin ones dropped, and bursts reported", () => {
  const pool = (over = {}) => ({
    attributes: {
      base_token_price_usd: "2.5", address: "0xPOOL", name: "GEN / USDC 0.01%", reserve_in_usd: "400000",
      price_change_percentage: { m5: "-3.5", h1: "2.65", h24: "-12.1" },
      transactions: { m5: { buys: 73, sells: 79 }, h24: { buys: 900, sells: 800 } },
      volume_usd: { m5: "90000", h1: "240000", h24: "5000000" }, ...over,
    },
    relationships: { base_token: { data: { id: "base_0xTOKEN" } }, dex: { data: { id: "uniswap-v3-base" } } },
  });
  const [p, ...rest] = parseTrendingPools({ data: [pool(), pool({ reserve_in_usd: "900" })] }, "base");
  assert.equal(rest.length, 0);
  assert.deepEqual([p.symbol, p.address, p.chain, p.liquidity_usd], ["GEN", "0xTOKEN", "base", 400000]);
  const m = dexSpike(p, 0);
  assert.deepEqual([m.side, m.amount_usd, m.detail.times_normal, m.source], ["sell", 90000, 4.5, "geckoterminal"]);
  assert.equal(parseTrendingPools({ data: [pool({ reserve_in_usd: "900" })] }, "base").length, 0);
  assert.deepEqual(parseTrendingPools(null, "base"), []);
});

test("trending tokens are read from DexScreener's bare-array answer", async () => {
  const { resolvePairs } = await import("../src/services/data.js");
  globalThis.fetch = async () => new Response(JSON.stringify([{ chainId: "solana", pairAddress: "P", baseToken: { address: "A", symbol: "X" }, liquidity: { usd: 5 } }]));
  try {
    assert.equal((await resolvePairs([{ chainId: "solana", tokenAddress: "A" }]))[0].pairAddress, "P");
  } finally {
    globalThis.fetch = realFetch;
  }
});
