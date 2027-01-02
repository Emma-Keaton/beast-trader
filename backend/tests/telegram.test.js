import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { config } from "../src/config.js";
import { dailySummary, handleUpdate, sendDailySummaries, setupBot } from "../src/services/telegram.js";
import { livePrice, marketSnapshot } from "../src/services/snapshot.js";
import { alertOrder, alertSettled } from "../src/services/tradealerts.js";
import { settleOrders } from "../src/services/executor.js";
import { getSettings, insertRow, putSettings } from "../src/store.js";

const realFetch = globalThis.fetch;
let sent;
beforeEach(() => {
  sent = [];
  Object.assign(config.telegram, { botToken: "123:test", webhookSecret: "hook-secret-for-tests", webAppUrl: "https://app.example", adminIds: ["1"] });
  config.publicUrl = "https://api.example";
  globalThis.fetch = async (url, init) => (sent.push({ method: String(url).split("/").pop(), ...JSON.parse(init.body) }), { ok: true, json: async () => ({ ok: true }) });
});
afterEach(() => (globalThis.fetch = realFetch));

const uid = () => crypto.randomInt(1e9, 2e9);
const say = (id, text) => handleUpdate({ message: { message_id: 1, date: Date.now() / 1000, text, chat: { id, type: "private" }, from: { id } } });
const appUrl = (r) => r.reply_markup?.inline_keyboard[0][0].web_app?.url;

test("/start opens the Mini App and registers the user for alerts", async () => {
  const id = uid();
  const r = await say(id, "/start");
  assert.equal(appUrl(r), "https://app.example/");
  assert.ok(await getSettings(`tg:${id}`));
  await putSettings(`tg:${id}`, { trading_mode: "live" });
  assert.match((await say(id, "/start")).text, /using real money/);
  config.telegram.webAppUrl = "";
  assert.equal(appUrl(await say(id, "/start")), undefined, "Telegram rejects a button without an HTTPS address");
});

test("setup registers the webhook with its secret, the commands and the app button", async () => {
  assert.equal((await setupBot()).ok, true);
  assert.deepEqual(sent.map((s) => s.method), ["getWebhookInfo", "setWebhook", "setMyCommands", "setChatMenuButton", "setMyCommands", "getMe"]);
  sent.shift();
  assert.ok(!sent[1].commands.some((c) => ["admin", "kill"].includes(c.command)), "other people are not shown the admin commands");
  assert.deepEqual(sent[3].scope, { type: "chat", chat_id: 1 });
  assert.equal(sent[3].commands[0].command, "admin");
  assert.equal(sent[0].url, "https://api.example/api/telegram/webhook");
  assert.equal(sent[0].secret_token, "hook-secret-for-tests");
  assert.ok(["message", "channel_post", "callback_query"].every((u) => sent[0].allowed_updates.includes(u)));
  assert.equal(sent[2].menu_button.web_app.url, "https://app.example");
  config.publicUrl = "";
  assert.deepEqual(await setupBot(), { ok: false, missing: ["PUBLIC_URL"] });
});

test("the admin's Start still answers when Telegram refuses to list the commands", async () => {
  globalThis.fetch = async () => ({ ok: false, status: 400 });
  assert.equal(appUrl(await say(1, "/start")), "https://app.example/");
});

test("every advertised command answers", async () => {
  await setupBot();
  const id = uid();
  for (const { command } of sent[2].commands.filter((c) => !["analyze", "scan", "top"].includes(c.command))) {
    assert.doesNotMatch((await say(id, `/${command}`)).text, /don't know that command/, command);
  }
  assert.match((await say(id, "/admin")).text, /don't know that command/);
  const page = await say(1, "/admin");
  assert.match(page.text, /\/kill on/);
  assert.equal(appUrl(page), "https://app.example/admin");
  config.telegram.adminIds = [];
  const early = await say(id, "/admin");
  assert.match(early.text, new RegExp(String(id)));
  assert.equal(appUrl(early), undefined);
  assert.equal(appUrl(await say(id, "/wallet")), "https://app.example/account/wallet");
});

test("a coin is never priced from a token that only shares its symbol", async () => {
  // Every exchange is down. The pool search still answers, with an impostor.
  const fake = { chainId: "solana", dexId: "pumpswap", pairAddress: "P", baseToken: { symbol: "ZZBTC", name: "Fake", address: "A" }, quoteToken: { symbol: "SOL" }, priceUsd: "0.003", liquidity: { usd: 2e6 }, volume: { h24: 1e6 }, priceChange: { h24: 1 } };
  globalThis.fetch = async (url) => {
    if (!/dexscreener/.test(String(url))) throw new Error("offline");
    return new Response(JSON.stringify({ pairs: [fake] }), { headers: { "content-type": "application/json" } });
  };
  assert.equal(await marketSnapshot({ symbol: "ZZBTC" }), null);
  assert.equal(await livePrice("ZZBTC"), null);
  assert.equal((await marketSnapshot({ symbol: "ZZBTC", chain: "solana" })).price_usd, 0.003, "naming the chain still finds it");
});

test("a settled trade reports once, and /alerts turns it off", async () => {
  const id = uid();
  const order = { device_id: `tg:${id}`, symbol: "SOL", side: "BUY", mode: "paper", venue: "cex", status: "filled_paper", filled_price: 100, notional_usd: 50, due_at: new Date(Date.now() - 1000).toISOString() };
  await insertRow("orders", order);
  assert.equal(await settleOrders(`tg:${id}`, async () => 110), 1);
  assert.equal(await settleOrders(`tg:${id}`, async () => 110), 0);
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /Practice trade result: \+\$4\.9/);
  assert.equal(sent[0].chat_id, String(id));
  assert.match((await say(id, "/alerts trades off")).text, /trades: off/);
  await alertOrder(`tg:${id}`, { ...order });
  assert.equal(sent.length, 1);
});

test("alerts skip browser users and refusals, and never throw", async () => {
  const o = { symbol: "SOL", side: "BUY", mode: "paper", notional_usd: 5, limit_price: 1, pnl_usd: 1, pnl_pct: 0.1 };
  await alertOrder("a-browser-device", { ...o, status: "filled_paper" });
  await alertOrder(`tg:${uid()}`, { ...o, status: "blocked", note: "no" });
  assert.equal(sent.length, 0);
  globalThis.fetch = async () => { throw new Error("offline"); };
  await alertSettled(`tg:${uid()}`, o);
});

test("the daily summary keeps practice and real results apart and skips quiet users", async () => {
  const id = uid(), quiet = uid(), now = new Date().toISOString();
  await say(id, "/start");
  await say(quiet, "/start");
  const base = { device_id: `tg:${id}`, side: "BUY", status: "settled", settled_at: now, created_at: now };
  await insertRow("orders", { ...base, symbol: "SOL", mode: "paper", pnl_usd: 5 });
  await insertRow("orders", { ...base, symbol: "ETH", mode: "paper", pnl_usd: -2 });
  await insertRow("orders", { ...base, symbol: "BTC", mode: "live", pnl_usd: -1 });
  const text = await dailySummary(`tg:${id}`);
  assert.match(text, /LIVE<\/b>: 1 opened, 1 finished\nResult -\$1\.00 · 0 of 1/);
  assert.match(text, /Practice<\/b>: 2 opened, 2 finished\nResult \+\$3\.00 · 1 of 2 won\nBest SOL \+\$5\.00, worst ETH -\$2\.00/);
  sent.length = 0;
  await sendDailySummaries();
  const to = sent.map((s) => s.chat_id);
  assert.ok(to.includes(String(id)) && !to.includes(String(quiet)));
});
