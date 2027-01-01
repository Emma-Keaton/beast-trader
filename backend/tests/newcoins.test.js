import test from "node:test";
import assert from "node:assert/strict";
import { candidates, collectNewCoins, isCopy, newCoin, newCoins } from "../src/services/newcoins.js";
import { onchainProblem, scan, forget } from "../src/services/lab.js";
import { insertRow, saveState } from "../src/store.js";

const NOW = Date.now();
const HOUR = 3600_000;
const A = (n) => `0x${String(n).repeat(40).slice(0, 40)}`;
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const pool = (address, hours, o = {}) => ({
  chainId: "base", dexId: "uniswap", pairAddress: `p${address}${hours}`, baseToken: { address, symbol: o.symbol ?? "FRESH", name: "Fresh" }, quoteToken: { symbol: "WETH" },
  priceUsd: "2", liquidity: { usd: o.liquidity ?? 300_000 }, volume: { h24: o.volume ?? 400_000 }, priceChange: { h24: 40, h1: 8 }, txns: { h1: { buys: 90, sells: 30 } }, pairCreatedAt: NOW - hours * HOUR,
});

test("a coin is new by its first pool, and only listed when it can be sold again", () => {
  const coin = (...pools) => newCoin(pools, "base", A(1), NOW);
  assert.equal(coin(pool(A(1), 30)).symbol, "FRESH");
  assert.equal(coin(pool(A(1), 30), pool(A(1), 9000)), null, "an old coin with a new pool");
  assert.equal(coin(pool(A(1), 30), pool(A(2), 9000)), null, "its first pool listed it on the other side");
  assert.equal(coin(pool(A(1), 0.5)), null, "minutes old");
  assert.equal(coin(pool(A(1), 30, { liquidity: 20_000 })), null);
  assert.equal(coin(pool(A(1), 30, { volume: 500 })), null);
  assert.equal(coin(pool(A(1), 30, { symbol: "USDX" })), null);
  assert.equal(coin(pool(A(1), 30, { liquidity: 44_000_000 })), null, "a huge pool nobody trades in");
  const listed = { DOT: { price: 4 } };
  assert.deepEqual([isCopy({ symbol: "DOT", price_usd: 0.01 }, listed), isCopy({ symbol: "DOT", price_usd: 4.1 }, listed), isCopy({ symbol: "NEW", price_usd: 1 }, listed)], [true, false, false]);
  assert.equal(newCoin(null, "base", A(1), NOW), null);
});

test("both sides of a pool are looked at, but never dollars or broken addresses", () => {
  assert.deepEqual(candidates([{ tokens: [{ id: A(1) }, { id: USDC }] }, { tokens: [{ id: A(1) }, { id: "junk" }] }, {}], "base"), [A(1)]);
});

test("unsafe and unchecked coins are left out, and an answer is not asked for twice", async () => {
  await saveState("new_coins", null);
  const asked = [];
  const again = [];
  const o = {
    listed: {}, gapMs: 0,
    find: async (_now, due) => (due.length > 1 ? { ...Object.fromEntries(due.map((c) => [c, []])), base: [A(1), A(2), A(3)], solana: null } : (again.push(...due), { solana: [] })),
    pairsOf: async (_chain, a) => [pool(a, 30, { symbol: `C${a[2]}` })],
    safe: async (_chain, a) => (asked.push(a), a === A(1) ? [] : a === A(2) ? ["it can be bought but not sold"] : ["it could not be safety-checked"]),
  };
  assert.deepEqual(await collectNewCoins(o), { listed: 1, unsafe: 1, unchecked: 1 });
  const list = await newCoins();
  assert.deepEqual([list.coins.map((c) => c.symbol), list.unsafe], [["C1"], 1]);
  await collectNewCoins(o);
  assert.deepEqual(again, ["solana"], "only the chain that did not answer is searched again");
  assert.deepEqual(asked, [A(1), A(2), A(3), A(3)], "only the unanswered one is asked again");
  assert.equal((await collectNewCoins({ ...o, pairsOf: async () => { throw new Error("down"); } })).kept, true);
  assert.equal((await newCoins(NOW + 3 * HOUR)).coins.length, 0, "an old list is not shown as new");
});

test("the strategies consider new coins for everyone, and say that they are new", async () => {
  const v = await insertRow("strategy_versions", { strategy: "onchain", status: "active", source: "built", params: { stop: 0.1, target: 0.2, maxBars: 6 }, model: null, threshold: 0.5 });
  const pair = { symbol: "FRESH", chain: "base", address: A(1), price_usd: 2, liquidity_usd: 300_000, volume_h24: 400_000, change_1h: 8, change_24h: 40, buys_1h: 90, sells_1h: 30 };
  assert.equal(onchainProblem(pair), null);
  forget();
  const evidence = { at: Date.now(), moves: [], listed: {}, mood: 0, signals: [], tips: [] };
  const run = (safe) => scan({ evidence, bars: {}, fresh: [{ chain: "base", address: A(1), born_at: new Date(NOW - 30 * HOUR).toISOString() }], pairOf: async () => pair, safe });
  assert.equal((await run(async () => ["its code is not public"])).length, 0);
  const [trade] = (await run(async () => [])).filter((t) => t.version_id === v.id);
  assert.equal(trade.symbol, "FRESH");
  assert.equal(trade.evidence.picked, undefined, "not somebody's private choice");
  assert.match(trade.evidence.lines.join(" "), /new coin/);
});
