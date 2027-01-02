import test, { after, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { config } from "../src/config.js";
import { setTester, MAX_TESTERS } from "../src/services/access.js";
import { planStart, sellStock, startArbitrage, tellWaiting } from "../src/services/arbstart.js";
import { goOn, moneyChecks, perTradeUsd } from "../src/services/guard.js";
import { forget } from "../src/services/lab.js";
import { evenOut } from "../src/services/livearb.js";
import { base58 } from "../src/services/onchain/swap.js";
import { CHAINS, toRaw } from "../src/services/onchain/chains.js";
import { createFeeWallet, feePolicies, payFirstFee, setDailyLimit, solTransfer, spending } from "../src/services/onchain/feewallet.js";
import { readTransaction } from "../src/services/onchain/swap.js";
import { cache } from "../src/services/data.js";
import { careFor } from "../src/services/walletcare.js";
import { sellEverything } from "../src/services/sellall.js";
import { encryptSecret, findRows, getSettings, insertRow, loadState, putSettings, saveState, updateWhere } from "../src/store.js";
import { invite, rich } from "./helpers.js";

const DAY = 86_400_000;
let n = 0;
const id = (p = "tg:5") => `${p}${Date.now()}${++n}`;
const names = (checks) => checks.filter((c) => !c.passed).map((c) => c.name);

/** Messages are caught here instead of going to Telegram. */
const said = [];
const realFetch = globalThis.fetch;
let world = null;
before(() => {
  config.telegram.botToken = "test";
  config.network = "mainnet";
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    const body = init.body ? JSON.parse(init.body) : null;
    const json = (x, status = 200) => new Response(JSON.stringify(x), { status });
    if (u.includes("api.telegram.org")) { if (body?.text) said.push(body); return json({ ok: true, result: {} }); }
    if (world) return json(...[].concat(world(u, body, init)));
    return json({ error: "nothing there" }, 404);
  };
});
after(() => { globalThis.fetch = realFetch; });
beforeEach(() => { said.length = 0; world = null; Object.assign(process.env, { LIVE_TRADING_ENABLED: "true", LIVE_ARBITRAGE_ENABLED: "true" }); });
after(() => { process.env.LIVE_TRADING_ENABLED = "false"; delete process.env.LIVE_ARBITRAGE_ENABLED; });

const loss = (device, pnl_usd, ago = 0) => insertRow("orders", { device_id: device, symbol: "X", mode: "live", venue: "dex", side: "BUY", status: "settled", pnl_usd, settled_at: new Date(Date.now() - ago).toISOString() });

test("only invited people may use real money, and there are only so many places", async () => {
  const d = id();
  assert.deepEqual(names(await moneyChecks(d, { settings: {}, notionalUsd: 5 }, { fundsOf: rich() })), ["approved"]);
  await saveState("testers", Object.fromEntries(Array.from({ length: MAX_TESTERS }, (_, i) => [`t${i}`, "x"])));
  assert.match(await setTester(d, true), /places are taken/);
  await setTester("t0", false);
  assert.equal(await setTester(d, true), null);
  assert.deepEqual(names(await moneyChecks(d, { settings: {}, notionalUsd: 5 }, { fundsOf: rich() })), []);
  await setTester(d, false);
  assert.deepEqual(names(await moneyChecks(d, { settings: {}, notionalUsd: 5 }, { fundsOf: rich() })), ["approved"]);
});

test("a tenth per trade, enough to begin, and nothing when the balance is unknown", async () => {
  const d = await invite(id());
  const ask = async (usd, o = {}, settings = {}) => names(await moneyChecks(d, { settings, notionalUsd: 5, ...o }, { fundsOf: rich(usd) }));
  assert.deepEqual(await ask(50), []);
  assert.deepEqual(await ask(50, { notionalUsd: 6 }), ["share_cap"]);
  assert.deepEqual(await ask(50, { notionalUsd: 25, pair: true }), [], "buying and selling at once is no bet on the price");
  assert.deepEqual(await ask(30), ["enough_money"]);
  assert.deepEqual(await ask(41), [], "a small loss after starting does not end it");
  assert.deepEqual(await ask(500, {}, { autopilot: false }), ["switched_on"]);
  assert.deepEqual(await ask(500, { byHand: true }, { autopilot: false }), [], "their own trades still work while Beast is paused");
  assert.deepEqual([perTradeUsd(50), perTradeUsd(123.456), perTradeUsd(20)], [5, 12.34, 5]);
  for (const fundsOf of [async () => ({ total_usd: null }), async () => { throw new Error("down"); }]) {
    assert.deepEqual(names(await moneyChecks(d, { settings: {}, notionalUsd: 5 }, { fundsOf })), ["balance_known"]);
  }
  const eth = (usd) => async () => ({ total_usd: 5000, sources: [{ ok: true, chain: "ethereum", total_usd: usd }, { ok: true, chain: "base", total_usd: 4000 }] });
  assert.deepEqual(names(await moneyChecks(d, { settings: {}, notionalUsd: 5, chain: "ethereum" }, { fundsOf: eth(100) })), ["enough_money"]);
  assert.deepEqual(names(await moneyChecks(d, { settings: {}, notionalUsd: 5, chain: "ethereum" }, { fundsOf: eth(200) })), []);
});

test("5% in a day stops the day, 20% stops until they say so", async (t) => {
  const d = await invite(id());
  const ask = async (usd) => names(await moneyChecks(d, { settings: (await getSettings(d)) ?? {}, notionalUsd: 5 }, { fundsOf: rich(usd) }));
  await putSettings(d, {});
  await loss(d, -4);
  assert.deepEqual(await ask(96), []);
  await loss(d, -2);
  assert.deepEqual(await ask(94), ["day_loss"]);
  await updateWhere("orders", { device_id: d }, { settled_at: new Date(Date.now() - 3 * DAY).toISOString() });
  assert.deepEqual(await ask(94), [], "the next day goes on");
  await loss(d, -15, 2 * DAY);
  assert.deepEqual(await ask(79), ["total_loss"]);
  assert.equal(said.length, 1);
  assert.match(said[0].text, /stopped buying/);
  assert.deepEqual(await ask(5000), ["loss_pause"], "more money does not undo it");
  assert.equal(said.length, 1, "said once");
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  await loss(d, -20);
  await goOn(d);
  assert.deepEqual(await ask(79), ["day_loss"], "the day's own limit still holds");
  t.mock.timers.tick(DAY);
  assert.deepEqual(await ask(79), [], "counted afresh from here, without the loss of that same moment");
});

// ── fee wallet ────────────────────────────────────────────────────────────

const EVM = "0x1111111111111111111111111111111111111111";
const SOL = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

test("the fee wallet pays once per person and network, inside its limits", async () => {
  Object.assign(config.privy, { appId: "app", appSecret: "secret", signerId: "quorum", policyOwnerId: "owner", authorizationKey: (await import("../scripts/privy-setup.js")).newKey().privateKey });
  const made = [];
  const sent = [];
  let native = 10n ** 18n;
  let theirs = 0n;
  let down = false;
  world = (u, body) => {
    if (u.endsWith("/v1/policies")) return { id: `policy-${body.chain_type}` };
    if (u.endsWith("/v1/wallets")) { made.push(body); return { id: `w-${body.chain_type}`, address: body.chain_type === "solana" ? SOL : EVM }; }
    if (u.endsWith("/rpc") && u.includes("privy")) { if (down) return [{ error: "gateway" }, 502]; sent.push(body); return { data: { hash: `0x${sent.length}` } }; }
    if (body?.method === "eth_getBalance") return { jsonrpc: "2.0", result: `0x${(body.params[0] === EVM ? native : theirs).toString(16)}` };
    if (body?.method === "eth_getTransactionReceipt") return { jsonrpc: "2.0", result: { status: "0x1", logs: [] } };
    return [{ error: "no" }, 404];
  };
  await cache.fetch("prices:binance", async () => ({ ETH: 3000, BNB: 600, SOL: 60 }), 1e9);
  assert.deepEqual(await payFirstFee("a", "base", "0xaa"), { status: "none" });
  const [w] = await Promise.all([createFeeWallet(), createFeeWallet()]);
  assert.equal((await createFeeWallet()).evm.id, w.evm.id);
  assert.ok(made.every((b) => b.owner_id === "owner" && b.additional_signers[0].override_policy_ids.length === 1));

  const to = "0x2222222222222222222222222222222222222222";
  const first = await payFirstFee("a", "base", to);
  assert.equal(first.status, "sent");
  assert.equal(BigInt(sent[0].params.transaction.value), toRaw(CHAINS.base.firstFee, 18));
  assert.equal(sent[0].params.transaction.data, undefined);
  assert.equal((await payFirstFee("a", "base", to)).status, "paid");
  assert.equal((await payFirstFee("a", "base", to)).status, "paid");
  assert.equal(sent.length, 1, "never twice");

  native = 1n;
  assert.equal((await payFirstFee("b", "base", to)).status, "empty");
  native = 10n ** 18n;
  await setDailyLimit(1);
  assert.equal((await payFirstFee("b", "base", to)).status, "limit", "a second $1.08 is over $1 a day");
  await setDailyLimit(20);

  // No answer: it may have gone through, so the same request is repeated, never a new one.
  down = true;
  const lost = await payFirstFee("c", "bsc", to);
  assert.equal(lost.status, "unknown");
  down = false;
  theirs = toRaw(CHAINS.bsc.firstFee, 18);
  assert.equal((await payFirstFee("c", "bsc", to)).status, "paid", "the money is there");
  assert.equal(sent.length, 1);
  const rows = (await findRows("app_state", { "value->>kind": "first_fee" })).map((r) => r.value);
  assert.ok(spending(rows).month_usd > 1);
  assert.equal(spending([{ status: "failed", usd: 5, at: new Date().toISOString() }]).month_usd, 0);
});

test("the fee wallet's permission covers one small payment and nothing else", () => {
  const p = feePolicies();
  const text = JSON.stringify(p);
  assert.ok(!/DENY|"\*"|exportPrivateKey|personal_sign|calldata/.test(text));
  for (const r of p.ethereum.rules) {
    const c = Object.values(CHAINS).find((x) => String(x.id) === r.conditions[0].value);
    const most = BigInt(r.conditions[1].value);
    assert.ok(most >= toRaw(c.firstFee, 18) && most <= toRaw(c.firstFee * 1.06, 18), c.label);
    assert.ok(r.name.length <= 50);
  }
  assert.equal(p.solana.rules.length, 1);
  const t = readTransaction(solTransfer({ from: SOL, to: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", lamports: 12_000_000n, blockhash: SOL }));
  assert.deepEqual([t.payer, t.signers, t.instructions.length, t.instructions[0].program], [SOL, 1, 1, "11111111111111111111111111111111"]);
  assert.deepEqual([t.instructions[0].data.readUInt32LE(0), t.instructions[0].data.readBigUInt64LE(4)], [2, 12_000_000n]);
  assert.equal(base58(Buffer.alloc(32)), "1".repeat(32));
});

// ── looking after wallets ─────────────────────────────────────────────────

const holder = async (extra = {}, w = {}) => {
  const d = id();
  await putSettings(d, { trading_wallet: { evm: { id: "e", address: EVM }, solana: { id: "s", address: SOL }, backup: true, ...w }, ...extra });
  return invite(d);
};
const at = (chain, o) => async () => Object.keys(CHAINS).map((c) => ({ chain: c, usdc: 0, usdt: 0, native: 0, ready: false, ...(c === chain ? o : {}) }));

test("money arriving is noticed, and the wallet gets ready by itself", async () => {
  const d = await holder({ funding: { from: "exchange", step: 2, at: new Date().toISOString() } });
  const swaps = [];
  const paid = [];
  const go = (o, now = Date.now()) => careFor(d, { balancesOf: at("solana", o), open: true, now, pricesOf: async () => ({ SOL: 60 }), swapOf: async (j) => { swaps.push(j); return { status: "filled" }; }, payOf: async (...a) => { paid.push(a); return { status: paid.length === 1 ? "empty" : "sent" }; } });
  await go({ usdt: 5 });
  assert.match(said[0].text, /\$5\.00 arrived[^]*send the rest now/);
  assert.equal((await getSettings(d)).funding, undefined);
  assert.equal(paid.length, 0, "no fee is paid for a small test");

  assert.deepEqual(await go({ usdt: 60 }), ["solana"]);
  assert.match(said[1].text, /\$55\.00 arrived/);
  assert.match(said[2].text, /getting your wallet ready/);
  await go({ usdt: 60 });
  assert.equal(said.length, 3, "nothing is said twice");
  assert.equal(paid.length, 2);

  await go({ usdt: 60, native: 0.012 });
  assert.deepEqual([swaps[0].from, swaps[0].to, swaps[0].amount], [CHAINS.solana.usdt, CHAINS.solana.usdc, 60_000_000n]);
  await go({ usdc: 59.9, native: 0.0119 });
  assert.equal(swaps[1].to, CHAINS.solana.nativeToken);
  assert.ok(swaps[1].amount >= 1_000_000n && swaps[1].amount <= 6_000_000n, String(swaps[1].amount));
  await go({ usdc: 58.8, native: 0.03 });
  assert.match(said.at(-1).text, /ready on Solana/);
  const quiet = said.length;
  await go({ usdc: 58.8, native: 0.03 });
  assert.deepEqual([said.length, swaps.length], [quiet, 2]);
});

test("an unclear swap is left alone, a closed app moves nothing, and a sale is not a deposit", async () => {
  const d = await holder();
  let swaps = 0;
  const go = (o, x = {}) => careFor(d, { balancesOf: at("base", o), open: true, pricesOf: async () => ({}), swapOf: async () => { swaps++; return { status: "unknown" }; }, payOf: async () => ({ status: "sent" }), ...x });
  await go({ usdt: 60, native: 1 }, { open: false });
  assert.equal(swaps, 0);
  await go({ usdt: 60, native: 1 });
  await go({ usdt: 60, native: 1 });
  assert.equal(swaps, 1);
  await go({ usdt: 60, native: 1 }, { now: Date.now() + 30 * 60_000 });
  assert.equal(swaps, 2);
  const before = said.length;
  await insertRow("orders", { device_id: d, mode: "live", venue: "dex", chain: "base", side: "BUY", status: "settled", symbol: "X", settled_at: new Date(Date.now() + 30 * 60_000).toISOString() });
  await go({ usdc: 90, native: 1 }, { now: Date.now() + 31 * 60_000 });
  assert.equal(said.length, before);
  await go({ usdc: 90, native: 1 }, { now: Date.now() + 60 * 60_000 });
  await go({ usdc: 40, native: 1 }, { now: Date.now() + 90 * 60_000 });
  assert.match(said.at(-1).text, /\$50\.00 left your Beast wallet/);
  await go({ usdc: 90, native: 1 }, { now: Date.now() + 91 * 60_000 });
  await careFor(d, { balancesOf: async () => Object.keys(CHAINS).map((chain) => ({ chain, usdc: null, usdt: null, native: null })), open: true });
  assert.equal((await loadState(`care:${d}`)).seen.base, 90, "an unreadable network is not an empty one");
});

test("reminders: backup email, saved keys and a half-finished deposit", async () => {
  const d = await holder({ funding: { from: "none", step: 1, at: new Date(Date.now() - 2 * DAY).toISOString(), reminded: 0 } }, { backup: false });
  const go = (o) => careFor(d, { balancesOf: at("base", o), open: false });
  await go({});
  await go({});
  assert.deepEqual(said.map((m) => /were adding money/.test(m.text)), [true]);
  await go({ usdc: 250, native: 1 });
  assert.ok(said.some((m) => /backup email/.test(m.text)) && said.some((m) => /over \$200/.test(m.text)));
  const before = said.length;
  await go({ usdc: 250, native: 1 });
  assert.equal(said.length, before);
});

// ── arbitrage ─────────────────────────────────────────────────────────────

const book = (bid, ask) => ({ bids: [[bid, 1e6]], asks: [[ask, 1e6]] });
/** Two pretend exchanges that remember what they hold. */
function exchanges({ books = { okx: book(0.999, 1), kucoin: book(0.999, 1) }, have = { okx: { USDT: 100, GAPC: 0 }, kucoin: { USDT: 100, GAPC: 0 } }, answer = null } = {}) {
  const sent = [];
  return {
    sent, books, have,
    fundsOf: async () => ({ total_usd: 200, free: { cex: 100 }, sources: Object.keys(have).map((v) => ({ id: v, ok: true, free_usd: have[v].USDT, assets: [] })) }),
    fetchBalance: async (_d, v) => ({ ok: true, balances: Object.entries(have[v]).map(([asset, free]) => ({ asset, free })) }),
    placeOrder: async (_d, v, o) => {
      sent.push({ venue: v, ...o });
      if (answer) return answer;
      const sign = o.side === "BUY" ? 1 : -1;
      have[v].GAPC += sign * o.amount;
      have[v].USDT -= sign * o.amount * o.price;
      return { ok: true, status: "filled", filled: o.amount, price: o.price };
    },
    fetchFills: async () => ({ ok: false }),
    commonAmount: async (_s, a) => Math.floor(a * 100) / 100,
    orderBook: async (v) => books[v],
    pause: async () => {},
  };
}
const trader = async () => {
  const d = id("arb-start-");
  const key = { apiKey: encryptSecret("k", d), apiSecret: encryptSecret("s", d) };
  await putSettings(d, { trading_mode: "live", trade_authority: "auto", risk_level: 50, exchanges: { okx: key, kucoin: key }, exchange_id: "okx" });
  return invite(d);
};
const proof = async (on) => {
  if (on) {
    const [old] = await findRows("strategy_versions", { strategy: "arb_gap", status: "active" }, { limit: 1 });
    const version = old ?? (await insertRow("strategy_versions", { strategy: "arb_gap", status: "active", source: "built", params: {}, model: null, threshold: 0, backtest: { returns: [] } }));
    for (let i = 0; i < 80; i++) {
      const t = new Date(Date.now() - (30 - i / 4) * DAY).toISOString();
      await insertRow("lab_trades", { strategy: "arb_gap", version_id: version.id, symbol: "PROOF", chain: "cex", venue: "arb", entry_price: 1, status: "settled", return_pct: i % 9 ? 0.002 + (i % 5) / 5000 : -0.001, bar_at: t, opened_at: t, settled_at: t, due_at: t });
    }
  }
  forget();
};

test("arbitrage starts only with the plan they saw, buys half, evens out and sells again", async () => {
  await insertRow("lab_trades", { strategy: "arb_gap", symbol: "GAPC", chain: "cex", venue: "arb", status: "open", opened_at: new Date().toISOString(), evidence: { route: { buy: "okx", sell: "kucoin" } } });
  const d = await trader();
  const ex = exchanges();
  assert.match((await planStart(d, 10, ex)).problem, /Choose an amount/);
  assert.ok((await planStart(d, 5000, ex)).buy_usd < 2500, "one trade's limit holds here too");
  const short = exchanges({ have: { okx: { USDT: 10 }, kucoin: { USDT: 100 } } });
  assert.match((await planStart(d, 100, short)).problem, /needs \$50\.00 in USDT for this\. OKX has \$10\.00/);
  const plan = await planStart(d, 100, ex);
  assert.deepEqual([plan.symbol, plan.home, plan.away, plan.buy_usd, plan.problem], ["GAPC", "kucoin", "okx", 50, undefined]);

  // Not proven yet: remembered, nothing bought, and told once when it is ready.
  await proof(false);
  assert.deepEqual(await startArbitrage(d, { total_usd: 100, agreed: plan }, ex), { waiting: true });
  assert.equal(ex.sent.length, 0);
  const row = async () => [{ device_id: d, settings: await getSettings(d) }];
  assert.equal(await tellWaiting(await row()), 0);
  await proof(true);
  assert.equal(await tellWaiting(await row()), 1);
  assert.equal(await tellWaiting(await row()), 0);
  assert.equal(ex.sent.length, 0, "ready is not the same as agreed");

  assert.equal((await startArbitrage(d, { total_usd: 100, agreed: { ...plan, symbol: "OTHER" } }, ex)).status, 409);
  const both = await Promise.all([startArbitrage(d, { total_usd: 100, agreed: plan }, ex), startArbitrage(d, { total_usd: 100, agreed: plan }, ex)]);
  assert.equal(both.filter((r) => r.started).length, 1, JSON.stringify(both));
  assert.equal(ex.sent.length, 1, "bought once, however often it is tapped");
  assert.ok(ex.sent[0].amount * ex.sent[0].price <= 50);
  let s = await getSettings(d);
  assert.equal(s.real_arbitrage, true);
  assert.equal(s.arb_starting, undefined);

  // The coin moved over in a gap. It goes back only when the prices meet.
  const coins = ex.have.kucoin.GAPC;
  Object.assign(ex.have, { okx: { USDT: 50, GAPC: coins }, kucoin: { USDT: 102, GAPC: 0 } });
  await putSettings(d, { ...s, arb: { ...s.arb, stock: { kucoin: 0, okx: coins } } });
  ex.books.kucoin = book(1.01, 1.011);
  assert.match((await evenOut(d, ex)).reason, /not met/);
  ex.books.kucoin = book(0.999, 0.9992);
  const r = await evenOut(d, ex);
  assert.equal(r.action, "traded", r.reason);
  s = await getSettings(d);
  assert.ok(s.arb.stock.kucoin > 40 && s.arb.stock.okx < 2, JSON.stringify(s.arb.stock));
  assert.equal(await evenOut(d, ex), null, "nothing more to do");

  ex.have.kucoin.GAPC += 500; // their own coins
  const before = ex.sent.length;
  const end = await sellStock(d, ex);
  assert.equal(end.sold, true, end.error);
  assert.ok(ex.sent.slice(before).every((o) => o.side === "SELL" && o.amount <= coins));
  assert.ok(ex.have.kucoin.GAPC >= 499, "their own coins stay");
  s = await getSettings(d);
  assert.deepEqual([s.arb, s.real_arbitrage], [undefined, false]);
  assert.ok(Math.abs(end.pnl_usd) < 1);
  assert.equal(await sellStock(d, ex), null);
});

test("when an exchange won't say whether it bought, nothing is started", async () => {
  await proof(true);
  const d = await trader();
  const ex = exchanges({ answer: { ok: false, status: "unknown" } });
  const plan = await planStart(d, 100, ex);
  const r = await startArbitrage(d, { total_usd: 100, agreed: plan }, ex);
  assert.match(r.error, /did not say/);
  const s = await getSettings(d);
  assert.deepEqual([s.arb, s.arb_starting, s.real_arbitrage], [undefined, undefined, undefined]);
});

test("sell everything stops buying first, and says what is left", async () => {
  const d = id("sell-all-");
  await putSettings(d, {});
  const hold = (o) => insertRow("orders", { device_id: d, mode: "live", side: "BUY", status: "filled_live", qty: 1, notional_usd: 10, ...o });
  await hold({ symbol: "AAA", venue: "dex", chain: "base" });
  await hold({ symbol: "BBB", venue: "dex", chain: "base" });
  await hold({ symbol: "CCC", venue: "cex", chain: "cex", exchange_id: "okx" });
  await insertRow("orders", { device_id: d, mode: "paper", venue: "dex", side: "BUY", status: "filled_paper", symbol: "PAPER" });
  const r = await sellEverything(d, {
    priceOf: async () => 5, stock: async () => null,
    close: async (o) => { assert.equal((await getSettings(d)).autopilot, false); return o.symbol === "AAA" ? { status: "settled", pnl_usd: 1 } : { status: "filled_live", note: "no gas" }; },
    closeEx: async () => ({ status: "settled", pnl_usd: -1 }),
  });
  assert.deepEqual([r.sold.map((x) => x.symbol).sort(), r.left], [["AAA", "CCC"], [{ symbol: "BBB", why: "no gas" }]]);
});
