import test from "node:test";
import assert from "node:assert/strict";
import { coinKey, priceMove, strongest, worthTelling } from "../src/services/movers.js";
import { performers } from "../src/services/performers.js";
import { recentMovements } from "../src/services/marketflow.js";
import { insertRows, updateWhere } from "../src/store.js";

const NOW = Date.parse("2026-12-31T12:00:00Z");
const move = (symbol, chain, change_24h, o = {}) => priceMove({ symbol, chain, address: chain === "cex" ? null : `${chain}-${symbol}`, pool: chain === "cex" ? undefined : `p-${symbol}`, price: 1, volume: 9e6, change_24h, ...o }, NOW);
const send = (symbol, usd) => ({ kind: "whale_transfer", symbol, chain: "ethereum", side: "inflow", amount_usd: usd, detail: null, to_address: "0x1" });

test("only real price moves count", () => {
  assert.equal(move("SOL", "cex", 4), null);
  assert.equal(move("USDE", "cex", 30), null, "never a stablecoin");
  assert.equal(move("TRAP", "base", 90_000), null);
  assert.equal(move("THIN", "base", 80, { volume: 1000 }), null);
  assert.deepEqual([move("ZEC", "cex", -12).side, move("WIF", "solana", 5, { change_1h: 22 }).detail.hours], ["down", 1]);
  assert.equal(move("WIF", "solana", 60).tx_hash, move("WIF", "solana", 70).tx_hash, "recorded once per half day");
});

test("every chain gets a place, however wild another one is", () => {
  const all = [...[900, 800, 700, 600, 500].map((c, i) => move(`S${i}`, "solana", c)), move("B", "base", 45), move("P", "polygon", 41)];
  assert.deepEqual(strongest(all).map((m) => m.symbol), ["S0", "S1", "S2", "B", "P"]);
});

test("the chat hears about coins on every chain, not only huge stablecoin transfers", () => {
  const moves = [
    ...Array.from({ length: 20 }, () => send("USDT", 80_000_000)), send("USDC", 150_000_000), send("USDT", 120_000_000),
    move("ZEC", "cex", 14), move("AERO", "base", 55), move("WIF", "solana", 90), move("BONK", "solana", 80), move("JUP", "solana", 70),
    { kind: "cex_trade", symbol: "BTC", chain: "cex", side: "buy", amount_usd: 2e6, detail: { price: 1 } },
  ];
  const told = worthTelling(moves, {}, { now: NOW });
  assert.deepEqual(told.map((m) => m.symbol), ["WIF", "BONK", "AERO", "ZEC", "BTC", "USDC"], "two from one chain, one stablecoin, last");
  const again = worthTelling(moves, { [coinKey(told[0])]: NOW - 3600_000 }, { now: NOW });
  assert.ok(!again.some((m) => m.symbol === "WIF"), "not repeated within six hours");
  assert.deepEqual(worthTelling([send("USDT", 80_000_000)], {}, { now: NOW }), []);
});

test("one list of moves shows every kind, though transfers outnumber them all", async () => {
  const at = (i) => new Date(Date.now() - i * 1000).toISOString();
  const base = { token_amount: null, from_address: null, to_address: null, detail: null };
  await insertRows("money_movements", [
    ...Array.from({ length: 60 }, (_, i) => ({ ...base, ...send("USDT", 2e6), source: "ethereum", tx_hash: `mv-t${i}`, ts: at(i) })),
    { ...base, ...move("AERO", "base", 55), tx_hash: "mv-a", ts: at(500) },
  ]);
  const all = await recentMovements({ limit: 100 });
  assert.ok(all.some((m) => m.kind === "dex_move"));
  assert.ok(all.filter((m) => m.kind === "whale_transfer").length <= 7);
  assert.ok((await recentMovements({ kind: "movers" })).every((m) => m.kind.endsWith("_move")));
});

test("top performers include chains the live sweep never asks about", async () => {
  const ts = new Date().toISOString();
  await insertRows("dex_snapshots", [
    { symbol: "PGAS", chain: "polygon", address: "0x532f27101965dd16442E59d40670FaF5eBB142E4", pair_address: "0xp", price_usd: 2, price_change_1h: 1, price_change_24h: 33, liquidity_usd: 900_000, volume_usd: 1e6, ts },
    { symbol: "THIN", chain: "polygon", address: "0x632f27101965dd16442E59d40670FaF5eBB142E4", pair_address: "0xq", price_usd: 2, price_change_1h: 1, price_change_24h: 99, liquidity_usd: 900, volume_usd: 1e6, ts },
  ]);
  const { onchain } = await performers("24h");
  assert.ok(onchain.some((t) => t.symbol === "PGAS" && t.chain === "polygon"));
  assert.ok(!onchain.some((t) => t.symbol === "THIN"));
  await updateWhere("dex_snapshots", { chain: "polygon" }, { ts: "2020-01-01T00:00:00.000Z" }); // too old for any later test
});
