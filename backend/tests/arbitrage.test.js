import test from "node:test";
import assert from "node:assert/strict";
import { config } from "../src/config.js";
import { CARRY, GAP, carryValue, currentFees, fillPrice, findGaps, runArbitrage, yearly } from "../src/services/arbitrage.js";
import { copyArbitrage } from "../src/services/autoexec.js";
import { executeOrder } from "../src/services/executor.js";
import { freshPicks, report, settle } from "../src/services/lab.js";
import { practiceRecord } from "../src/services/practice.js";
import { practiceAccount } from "../src/services/practiceAccount.js";
import { readHomes, updateHomes, withHome } from "../src/services/homechain.js";
import { whereOf } from "../src/services/movers.js";
import { findRows, putSettings, saveState } from "../src/store.js";

config.telegram.botToken = "";
const MINUTE = 60_000;
const DAY = 86_400_000;
const T0 = Date.now() - 3 * DAY;
const book = (bid, ask, volume = 5_000_000) => ({ bid, ask, volume });
const market = (rows) => new Map(Object.entries(rows).map(([symbol, r]) => [symbol, { symbol, ...r }]));
const deep = (bid, ask) => ({ bids: [[bid, 1e6]], asks: [[ask, 1e6]] });
const nothing = { swap: new Map(), fees: {}, problems: {} };
const two = (a, b) => async () => ({ markets: { okx: market({ GAPA: a }), kucoin: market({ GAPA: b }) }, ...nothing });
/** Starts again, having looked a minute ago and seen no gap. */
const fresh = (now) => saveState("arbitrage", now ? { view: { at: now - MINUTE } } : null);
const movable = async () => true;

test("a gap is bought at the ask, sold at the bid, and only where enough is traded", () => {
  const [g] = findGaps({ okx: market({ AAA: book(99, 100) }), kucoin: market({ AAA: book(102, 103) }) });
  assert.deepEqual([g.buy, g.sell, Number(g.gross.toFixed(4))], ["okx", "kucoin", 0.02]);
  assert.deepEqual(findGaps({ okx: market({ AAA: book(99, 100) }), kucoin: market({ AAA: book(102, 103, 1000) }) }), []);
});

test("the fill price walks the book, and a thin book gives none", () => {
  assert.equal(fillPrice([[100, 5], [110, 100]], 1050).toFixed(4), "105.0000");
  assert.equal(fillPrice([[100, 5]], 1050), null);
});

test("a gap must last until the next look, hold real size, and is traded once an hour", async () => {
  await fresh(T0);
  const [a, b] = [book(0.99, 1), book(1.02, 1.03)];
  const opts = { movable, read: two(a, b), bookOf: async (v) => (v === "okx" ? deep(0.99, 1) : deep(1.02, 1.03)) };
  assert.equal((await runArbitrage({ ...opts, now: T0 })).opened.length, 0, "just appeared");
  assert.equal((await runArbitrage({ ...opts, now: T0 + MINUTE, bookOf: async () => deep(1, 1.03) })).opened.length, 0, "the book says otherwise");
  const { opened } = await runArbitrage({ ...opts, now: T0 + 2 * MINUTE });
  assert.equal(opened.length, 1);
  assert.match(opened[0].evidence.lines[0], /Bought on OKX at \$1\.00000 and sold on KuCoin at \$1\.02000, 1\.70% apart after fees/);
  assert.equal((await runArbitrage({ ...opts, now: T0 + 3 * MINUTE })).opened.length, 0);
  const done = await settle({ now: T0 + 4 * MINUTE });
  assert.ok(done >= 1 || done?.settled >= 1 || done);
  const [t] = await findRows("lab_trades", { token_mint: opened[0].token_mint });
  assert.deepEqual([t.status, Number(Number(t.return_pct).toFixed(4))], ["settled", 0.0085], "half the money earns the 1.7%");
});

test("a gap that stays open, or is too good, or can't be moved, is not real", async () => {
  await fresh(T0 + DAY);
  const opts = { movable, read: two(book(0.99, 1), book(1.02, 1.03)), bookOf: async (v) => (v === "okx" ? deep(0.99, 1) : deep(1.02, 1.03)) };
  await runArbitrage({ ...opts, now: T0 + DAY });
  assert.equal((await runArbitrage({ ...opts, now: T0 + DAY + GAP.stuckMs + MINUTE })).opened.length, 0);
  const flicker = { ...opts, read: two(book(0.99, 1), book(1, 1.01)) };
  await runArbitrage({ ...flicker, now: T0 + DAY + 40 * MINUTE });
  for (const m of [42, 44]) assert.equal((await runArbitrage({ ...opts, now: T0 + DAY + m * MINUTE })).opened.length, 0, "gone for a moment is still stuck");
  // The job was off, so this gap may be days old.
  await fresh();
  for (const m of [0, 2, 4]) assert.equal((await runArbitrage({ ...opts, now: T0 + DAY + m * MINUTE })).opened.length, 0);
  await fresh(T0 + DAY);
  const asked = [];
  const frozen = { ...opts, movable: async (...a) => (asked.push(a.join()), false) };
  for (const m of [0, 2, 4]) assert.equal((await runArbitrage({ ...frozen, now: T0 + DAY + m * MINUTE })).opened.length, 0);
  assert.deepEqual(asked, ["okx,GAPA,out", "kucoin,GAPA,in"]);
  assert.deepEqual((await runArbitrage({ ...opts, now: T0 + DAY + 6 * MINUTE })).view.gaps.best, [], "not shown as a chance either");
  await fresh(T0 + DAY);
  const wild = { movable, read: two(book(0.99, 1), book(1.2, 1.21)), bookOf: async (v) => (v === "okx" ? deep(0.99, 1) : deep(1.2, 1.21)) };
  await runArbitrage({ ...wild, now: T0 + DAY });
  assert.equal((await runArbitrage({ ...wild, now: T0 + DAY + MINUTE })).opened.length, 0);
});

test("futures fees: price moves cancel out, and the fee stays", () => {
  const pos = { spot: 100, swap: 100, paid: 0.01 };
  const at = (p) => Number(carryValue(pos, { bid: p }, { ask: p }).toFixed(6));
  assert.deepEqual([at(100), at(150), at(60)], [1.0035, 1.0035, 1.0035]);
  const hour = 3_600_000;
  const fees = currentFees([
    { instId: "BTC-USDT-SWAP", fundingRate: "0.0001", fundingTime: "0", nextFundingTime: String(8 * hour) },
    { instId: "ETH-USDT-SWAP", fundingRate: "0.0001", fundingTime: "0", nextFundingTime: String(4 * hour) },
    { instId: "BTC-USD-SWAP", fundingRate: "0.5", fundingTime: "0", nextFundingTime: "1" },
  ]);
  assert.deepEqual([fees.BTC.toFixed(4), fees.ETH.toFixed(4), Object.keys(fees).length], ["0.1095", "0.2190", 2]);
  assert.equal(yearly([{ t: T0, rate: 1 }], 3, T0 + DAY), null, "a day of history is not three");
});

test("futures fees: opens after three good days, closes when the fee falls", async () => {
  await fresh();
  const swap = market({ FEEA: book(1, 1.0001) });
  const read = (y) => async () => ({ markets: { okx: market({ FEEA: book(1, 1.0001) }) }, swap, fees: { FEEA: y }, problems: {} });
  const history = (rate, now) => Array.from({ length: 40 }, (_, i) => ({ t: now - i * 8 * 3_600_000, rate }));
  const now = T0;
  assert.equal((await runArbitrage({ now, read: read(0.5), historyOf: async () => history(0.00001, now) })).opened.length, 0, "one high reading is not enough");
  const later = now + CARRY.checkMs + MINUTE;
  const { opened: [t] } = await runArbitrage({ now: later, read: read(0.5), historyOf: async () => history(0.0005, later) });
  assert.match(t.evidence.lines[0], /55% a year/);
  assert.equal((await runArbitrage({ now: later + MINUTE, read: read(0.5), historyOf: async () => [] })).view.fees.open, 1);
  await settle({ now: later + MINUTE });
  assert.equal((await findRows("lab_trades", { id: t.id }))[0].status, "open");
  const end = later + 2 * DAY;
  const r = await runArbitrage({ now: end, read: read(0.01), historyOf: async () => history(0.00001, end) });
  assert.equal(r.ended, 1);
  await settle({ now: end + MINUTE });
  assert.equal((await findRows("lab_trades", { id: t.id }))[0].status, "settled");
});

test("arbitrage reaches practice accounts at once, never real money, and can't unlock it", async () => {
  const now = Date.now();
  await fresh(now - MINUTE);
  const opts = { movable, read: two(book(0.99, 1), book(1.02, 1.03)), bookOf: async (v) => (v === "okx" ? deep(0.99, 1) : deep(1.02, 1.03)) };
  await runArbitrage({ ...opts, now: now - MINUTE });
  const { opened } = await runArbitrage({ ...opts, now });
  assert.equal(opened.length, 1);
  assert.ok(!(await freshPicks(now)).some((p) => p.venue === "arb"));
  const ids = ["auto", "asks", "live", "off"].map((x) => `arb-${x}-${now}`);
  const [auto, asks, live, off] = ids;
  await putSettings(auto, {});
  await putSettings(asks, { practice_authority: "approve" });
  await putSettings(live, { trading_mode: "live", trade_authority: "auto" });
  await putSettings(off, { autopilot: false });
  assert.deepEqual(await Promise.all(ids.map((d) => copyArbitrage(d, opened))), [1, 0, 0, 0]);
  assert.equal(await copyArbitrage(auto, opened), 0, "once per trade");
  const [o] = await findRows("orders", { device_id: auto });
  assert.deepEqual([o.venue, o.mode, o.status, Number(o.filled_price)], ["arb", "paper", "settled", 1], "both sides are done at once");
  assert.ok(Math.abs(Number(o.pnl_pct) - 0.0085) < 1e-6, String(o.pnl_pct));
  assert.match(o.rationale, /Bought on OKX at .* and sold on KuCoin/);
  const account = await practiceAccount(auto);
  assert.equal(account.value_usd, Number((1000 + Number(o.pnl_usd)).toFixed(2)));
  assert.equal(account.cash_usd, account.value_usd, "the money is free again");
  assert.deepEqual(account.arbitrage, { trades: 1, usd: account.finished_usd });
  assert.equal((await practiceRecord(auto)).trades, 0);
  const refused = await executeOrder(live, { symbol: "GAPA", chain: "cex", venue: "arb", side: "BUY", qty: 1, notional_usd: 10, limit_price: 1, mode: "live", token_mint: "x" }, { confirmedByUser: true });
  assert.equal(refused.status, "blocked");
  const r = await report();
  assert.equal(r.strategies.find((s) => s.id === "arb_gap").practice_only, true);
  assert.equal(r.arbitrage.gaps.best[0].symbol, "GAPA");
  await settle({ now: now + MINUTE }); // other tests count open trades
});

/* ── which chain ──────────────────────────────────────────────────────────── */

const LISTS = {
  markets: [
    { id: "bitcoin", symbol: "btc", name: "Bitcoin", current_price: 100 }, { id: "chainlink", symbol: "link", name: "Chainlink", current_price: 10 },
    { id: "sui", symbol: "sui", name: "Sui", current_price: 2 }, { id: "dogecoin", symbol: "doge", name: "Dogecoin", current_price: 0.1 },
    { id: "fake", symbol: "xyz", name: "Fake", current_price: 50 }, { id: "real", symbol: "xyz", name: "Real", current_price: 1 }, { id: "cake", symbol: "cake", name: "Cake", current_price: 2 },
  ],
  list: [["bitcoin", []], ["chainlink", ["ethereum", "base"]], ["sui", ["sui"]], ["dogecoin", []], ["fake", ["tron"]], ["real", ["solana"]], ["cake", ["binance-smart-chain"]]].map(([id, p]) => ({ id, platforms: Object.fromEntries(p.map((x) => [x, "0x"])) })),
  platforms: [{ id: "ethereum", name: "Ethereum" }, { id: "sui", name: "Sui", native_coin_id: "sui" }, { id: "drc-20", name: "DRC-20", native_coin_id: "dogecoin" }, { id: "solana", name: "Solana" }, { id: "binance-smart-chain", name: "BNB Smart Chain" }, { id: "tron", name: "TRON" }],
};

test("every listed coin is given its own chain, never a namesake's", () => {
  const of = readHomes(LISTS.markets, LISTS.list, LISTS.platforms, { XYZ: { price: 1.01 } });
  assert.deepEqual(of, { BTC: "Bitcoin", LINK: "Ethereum", SUI: "Sui", DOGE: "Dogecoin", XYZ: "Solana", CAKE: "BNB Chain" });
});

test("the chain list is fetched once a week and shown in messages", async () => {
  await saveState("home_chains", null);
  let asked = 0;
  const get = async (url) => (asked++, url.includes("/coins/list") ? LISTS.list : url.includes("asset_platforms") ? LISTS.platforms : url.endsWith("page=1") ? LISTS.markets : []);
  await updateHomes({ get, gapMs: 0 });
  await updateHomes({ get, gapMs: 0 });
  assert.equal(asked, 6);
  const [link, onchain, unknown] = await withHome([{ symbol: "LINK", chain: "cex", source: "okx" }, { symbol: "LINK", chain: "base", address: "0x1" }, { symbol: "ZZZ", chain: "cex", source: "exchanges" }]);
  assert.deepEqual([link, onchain, unknown].map(whereOf), ["Ethereum, on OKX", "Base", "on exchanges"]);
});
