import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { issueToken } from "../src/auth.js";
import { choiceOf, performers, pickedCoins } from "../src/services/performers.js";
import { runAutoExecutor } from "../src/services/autoexec.js";
import { insertRow, putSettings, insertRows } from "../src/store.js";

const device = () => `perf-${crypto.randomUUID()}`;
const json = (x) => new Response(JSON.stringify(x), { headers: { "content-type": "application/json" } });
const TOKEN = `0x${"cd".repeat(20)}`;
const COINS = [["BTC", 100, 98, 9e9], ["WIF", 2, 1.5, 5e7], ["TINY", 1, 0.5, 1000], ["DOWN", 1, 2, 5e7], ["USDE", 1, 0.9, 5e7], ["kPEPE", 1, 0.5, 5e7], ["CLASH", 5, 4, 5e7]];
const pool = (liquidity) => ({ pairs: [{ chainId: "base", dexId: "uniswap", pairAddress: "0x1", baseToken: { address: TOKEN, symbol: "MEME", name: "Meme" }, quoteToken: { symbol: "WETH" }, priceUsd: "1", liquidity: { usd: liquidity }, volume: { h24: 9e5 }, priceChange: { h24: 40, h1: 5 }, txns: { h1: { buys: 30, sells: 10 } } }] });
let liquidity = 400_000;

const real = globalThis.fetch;
test.before(() => {
  globalThis.fetch = async (u, init) => {
    const url = String(u?.url ?? u);
    if (url.startsWith("http://127.0.0.1")) return real(u, init);
    if (url.includes("hyperliquid")) return json([{ universe: COINS.map(([name]) => ({ name })) }, COINS.map(([, p, prev, v]) => ({ markPx: p, prevDayPx: prev, dayNtlVlm: v, funding: 0, openInterest: 1 }))]);
    if (url.includes("coinpaprika")) return json([["WIF", "Dogwifhat", 2, 55, 90], ["BTC", "Bitcoin", 100, 3, 1], ["CLASH", "Another coin", 0.01, 900, 50]].map(([symbol, name, price, percent_change_7d, rank]) => ({ symbol, name, rank, quotes: { USD: { price, percent_change_7d } } })));
    if (url.includes("dexscreener") && url.includes("search")) return json(pool(liquidity));
    return new Response("{}", { status: 404 });
  };
});
test.after(() => (globalThis.fetch = real));

test("top performers are ranked, and hold only coins the AI can trade", async () => {
  const day = await performers("24h");
  assert.deepEqual(day.exchange.map((t) => t.symbol), ["WIF", "CLASH", "BTC"]);
  assert.deepEqual(day.onchain.map((t) => t.symbol), ["MEME"]);
  const week = await performers("7d");
  assert.deepEqual(week.exchange.map((t) => [t.symbol, t.change_7d]), [["WIF", 55], ["BTC", 3]], "a different coin with the same ticker is not mixed in");
});

test("a user picks coins, and the AI trades those for that user alone", async () => {
  const { createApp } = await import("../src/app.js");
  const srv = createApp().listen(0);
  const [a, b] = [device(), device()];
  const call = async (path, method = "GET", body) => {
    const r = await fetch(`http://127.0.0.1:${srv.address().port}/api${path}`, { method, headers: { Authorization: `Bearer ${issueToken(a)}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
    return [r.status, await r.json()];
  };
  try {
    const wif = { symbol: "WIF", chain: "coingecko" };
    assert.equal((await call("/watchlist", "POST", wif))[1].trade, false, "a star only follows");
    assert.ok(!(await pickedCoins()).listed.includes("WIF"));
    assert.equal((await call("/watchlist", "POST", { ...wif, trade: true }))[1].trade, true);
    assert.equal((await call("/watchlist", "POST", { symbol: "TINY", chain: "coingecko", trade: true }))[0], 400);
    assert.equal((await call("/watchlist", "POST", { symbol: "MEME", chain: "sui", address: TOKEN, trade: true }))[0], 400);
    assert.equal((await call("/watchlist", "POST", { symbol: "MEME", chain: "base", trade: true }))[0], 400, "no address");
    assert.equal((await call("/watchlist", "POST", { symbol: "MEME", chain: "base", address: TOKEN, trade: true }))[0], 201);
    assert.equal((await call("/watchlist", "POST", { ...wif, trade: "yes" }))[0], 400);
    assert.equal((await call("/markets/performers?window=9d"))[0], 400);
    assert.equal((await call("/markets/search?q=dogwif"))[1][0].symbol, "WIF");

    const picked = await pickedCoins();
    assert.deepEqual([picked.listed, picked.onchain], [["WIF"], [{ chain: "base", address: TOKEN }]]);
    const [own, other, mine, theirs] = [{ chain: "cex", symbol: "WIF", evidence: { picked: true } }, { chain: "cex", symbol: "BTC", evidence: {} }, await choiceOf(a, {}), await choiceOf(b, {})];
    assert.deepEqual([mine.wants(own), mine.wants(other)], [true, true]);
    assert.deepEqual([theirs.wants(own), theirs.wants(other)], [false, true], "somebody else's pick is not copied");
    const only = await choiceOf(a, { only_my_coins: true });
    assert.deepEqual([only.wants(own), only.wants(other)], [true, false]);
    assert.equal(only.wants({ chain: "base", symbol: "MEME", token_mint: TOKEN }), true);

    assert.equal((await call("/watchlist", "POST", { ...wif, trade: false }))[1].trade, false);
    assert.deepEqual((await pickedCoins()).listed, []);
  } finally {
    srv.close();
  }
});

test("only my coins, with none picked, buys nothing and says why", async () => {
  const d = device();
  await putSettings(d, { only_my_coins: true });
  assert.match((await runAutoExecutor(d, { picks: [] })).reason, /not picked any/);
  await insertRow("watchlist", { device_id: d, symbol: "WIF", chain: "coingecko", trade: true });
  assert.equal((await runAutoExecutor(d, { picks: [] })).ran, true);
});

// Last in this file: the list above must not see these coins.
test("top performers include chains the live sweep never asks about", async () => {
  const ts = new Date().toISOString();
  await insertRows("dex_snapshots", [
    { symbol: "PGAS", chain: "polygon", address: "0x532f27101965dd16442E59d40670FaF5eBB142E4", pair_address: "0xp", price_usd: 2, price_change_1h: 1, price_change_24h: 33, liquidity_usd: 900_000, volume_usd: 1e6, ts },
    { symbol: "THIN", chain: "polygon", address: "0x632f27101965dd16442E59d40670FaF5eBB142E4", pair_address: "0xq", price_usd: 2, price_change_1h: 1, price_change_24h: 99, liquidity_usd: 900, volume_usd: 1e6, ts },
  ]);
  const { onchain } = await performers("24h");
  assert.ok(onchain.some((t) => t.symbol === "PGAS" && t.chain === "polygon"));
  assert.ok(!onchain.some((t) => t.symbol === "THIN"));
});
