// An unsigned Jupiter swap (USDC to BONK) recorded from the public API.
const RECORDED = {"transaction":"AQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAQACEH6MCIdgv94d3c8ywX8gm4JC7lKq8TH6zYjQ6ixtCwbyFTta0aHknkf7F/x6xiaGQq1fK1ZQvyzVB9Ny2xITqe8dMJg/jq8QOKFRT4zSb8jVQppKOPUueJtaXCjRBNj7xCyS6F2BwiovQu8rsY6tvjjYpMHRQHgQsE9vcWRrwmJiRePeIPC0u4XqbT8gpISl4LL7TlXWMiIg4btpu8h4ymRM3cWYtgas/UVXxOeZ/0Tyrce6q1LM4VqxVmgQWWz0GWHe8zBq8Qw+WC9vA3UxZhm/u7LPIEMCJzqpIG/tXqKGXBl1Ekj3e99i8/YIkcpD/ZszWu09LMBhpYUbRsp26K17lXzj/1v/IeF/LdJSN9G+EmQPQyjlb9dUhgZPCLkYY486P7bAd7tEmoA8VQgvlrPl2bA6SkwyeQNV/upMZGlW0+qM9aysqM0FIHUSF1xDzvVKXdme3iCha1UlNzjzl9ze9AyM3r/hWqE9mOnOBYlOGTKxB5j3JyOJnpkTpIY+o9+vGfSs9gbJrqjja1BXESKsY5++jqVBJUMMYMMQ8ykQ+Ci1bC3whkQ+zCQu7ZiAP0yJXmbMF4/RvGDy1FmWULgDBkZv5SEXMv/srbpyw5vnvIzlu8X3EmssQ5s6QAAAAAR51VvyMcBu7nTFbs5oFQf9sbLeo/SOUQKxzaJWvBOPbE3CXwsa0eKZ9tJa92hUd1tBdOGewCCyvzqVNB30ht4DDgAFAmWUAwAOAAkDdlkAAAAAAAAPWyUAChEGBCgtLCwlDxEyJR8gHhARLCwrKDQzDzAxFxUpFxQWERAXKygTJSwsKicXEgsJDQEPFyIpFyQhERAXKygjJSwsKicXCAIDBwUMDy8sJRkQHQYYHBobLiZt0ZhTk3z+2OkNAC0xAQAAAADbpACF6wAAAGQACgAAAAQAAADNAGkcAAPSAAAAAJIIAAPSAAAAABUCAAMRARAnAwQEAAAAWXJJDgAAAABQABVTTwQAAAAAUACMDwwBAAAAAFAA26QAhesAAAAsAQUpv5UHKk+/BN9xdZPnOLzMIScoFcJHGoDZ+fVVsNSEJQIlNgIQAj3zvp+wCjk30LmTvtWW3FfmXJlUEWh9nmJ+r7beUWHeBkJKbEVtRAZHTUtJBwZsy5Qw0agEH2UTlal1qYOiB6d2LBfsmYsyhgsvMLPYkAZ5dnV6cXsDcm93bz1OVxSE5pgBm6Go15h3xMRL3EKTRh6y4FaMb6dYPikDNjcxBTA7NDkyeKO+J0WABJZUX3nYS8CCKviE3Kjg/tg7HK1tx6rnvngEkI+ZkQA=","taker":"9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM","inAmount":"20000000","inputMint":"EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v","outputMint":"DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263","priceImpact":-0.041005031426547524};
import test, { after, afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { config } from "../src/config.js";
import { createApp } from "../src/app.js";
import { issueToken } from "../src/auth.js";
import { findRows, getSettings, insertRow, putSettings, updateRow } from "../src/store.js";
import { executeOrder, settleOrders } from "../src/services/executor.js";
import { buildProposal, confirmProposal } from "../src/services/assisted.js";
import { CHAINS, toRaw } from "../src/services/onchain/chains.js";
import { drawTransaction } from "../src/services/onchain/linked.js";
import { tokenAccount } from "../src/services/onchain/net.js";
import { EVM_ROUTER, TOKEN_PROGRAM, policiesFor } from "../src/services/onchain/policy.js";
import { canonical, signRequest } from "../src/services/onchain/privy.js";
import { base58, checkSolana, readTransaction } from "../src/services/onchain/swap.js";
import { tokenRisks } from "../src/services/onchain/tokencheck.js";
import { exitReason, managePositions } from "../src/services/onchain/trade.js";
import { newKey } from "../scripts/privy-setup.js";
import { invite } from "./helpers.js";

const server = newKey();
const identity = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
Object.assign(config.privy, { appId: "app", appSecret: "secret", authorizationKey: server.privateKey, signerId: "quorum", policyOwnerId: "rules-owner" });
config.network = "mainnet"; // Every request below is answered by the pretend world.
const realFetch = globalThis.fetch;
const http = createApp().listen(0);
const base = `http://127.0.0.1:${http.address().port}`;
after(() => http.close());

const EVM = { id: "wallet-evm", address: "0x1111111111111111111111111111111111111111" };
const SOL = { id: "wallet-sol", address: RECORDED.taker };
const OWN = "0x2222222222222222222222222222222222222222";
const TOKEN = "0x532f27101965dd16442E59d40670FaF5eBB142E4";
const SAFE = { is_open_source: "1", buy_tax: "0", sell_tax: "0", is_honeypot: "0" };
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const pad = (a) => `0x${a.replace(/^0x/, "").toLowerCase().padStart(64, "0")}`;
const hex = (n) => `0x${BigInt(n).toString(16)}`;

/** A pretend chain, swap service, safety service and Privy. No request leaves the machine. */
let w;
beforeEach(() => {
  process.env.LIVE_TRADING_ENABLED = "true";
  w = {
    balances: { [CHAINS.base.usdc.toLowerCase()]: 200_000_000n, [TOKEN.toLowerCase()]: 0n },
    native: 10n ** 17n, allowance: 0n, rate: 2n, usdOut: "19.9", router: EVM_ROUTER, recipient: EVM.address,
    risk: SAFE, receipts: {}, sent: [], privyDown: false, noReceipt: false, solSigned: [], executeFails: false,
  };
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.startsWith("http://127.0.0.1")) return realFetch(url, init);
    const body = init.body ? JSON.parse(init.body) : null;
    const out = answer(u, body, init);
    return new Response(JSON.stringify(out.error ? { error: out.error } : out.json), { status: out.status ?? 200 });
  };
});
afterEach(() => {
  globalThis.fetch = realFetch;
  process.env.LIVE_TRADING_ENABLED = "false";
});

function answer(u, body, init) {
  if (body?.jsonrpc) return { json: { result: body.method.startsWith("get") ? solRpc(body) : evmRpc(body) } };
  if (u.includes("gopluslabs")) return { json: { result: { [u.split("=")[1].toLowerCase()]: w.risk, [u.split("=")[1]]: w.risk } } };
  if (u.includes("/api/v1/routes")) {
    const q = new URL(u).searchParams;
    return { json: { data: { routerAddress: w.router, routeSummary: { tokenIn: q.get("tokenIn"), tokenOut: q.get("tokenOut"), amountIn: q.get("amountIn"), amountOut: String(BigInt(q.get("amountIn")) * w.rate), amountInUsd: "20", amountOutUsd: w.usdOut } } } };
  }
  if (u.includes("/route/build")) {
    const s = body.routeSummary;
    return { json: { data: { routerAddress: w.router, amountIn: s.amountIn, amountOut: s.amountOut, data: `0xe21fd0e9${pad(s.tokenIn).slice(2)}${pad(s.tokenOut).slice(2)}${pad(w.recipient).slice(2)}` } } };
  }
  if (u.includes("api.jup.ag") && u.includes("/order")) return { json: { ...RECORDED, requestId: "r", ...w.jup } };
  if (u.includes("api.jup.ag")) return w.executeFails ? { status: 504, error: "timeout" } : { json: { status: "Success" } };
  if (u.includes("api.privy.io")) return privyApi(u, body, init);
  throw new Error(`unexpected request to ${u}`);
}

function privyApi(u, body, init) {
  if (u.endsWith("/jwks.json")) return { json: { keys: [{ ...identity.publicKey.export({ format: "jwk" }), kid: "k1" }] } };
  if (u.endsWith("/v1/policies")) {
    w.policies = [...(w.policies ?? []), body];
    return { json: { id: body.chain_type === "solana" ? "pol-sol" : "pol-evm" } };
  }
  if (u.includes("/users/")) return { json: { linked_accounts: w.accounts } };
  if (u.endsWith("/rpc")) {
    // The request must carry a signature only this server's key can make.
    const headers = { "privy-app-id": "app", "privy-idempotency-key": init.headers["privy-idempotency-key"] };
    const payload = canonical({ version: 1, method: "POST", url: u, body, headers });
    assert.ok(crypto.verify("sha256", Buffer.from(payload), crypto.createPublicKey({ key: Buffer.from(server.publicKey, "base64"), format: "der", type: "spki" }), Buffer.from(init.headers["privy-authorization-signature"], "base64")));
    if (w.privyDown) return { status: 502, error: "bad gateway" };
    if (body.method === "signTransaction") {
      const tx = Buffer.from(body.params.transaction, "base64");
      tx.fill(7, 1, 65);
      w.solSigned.push(base58(tx.subarray(1, 65)));
      return { json: { data: { signed_transaction: tx.toString("base64") } } };
    }
    return { json: { data: { hash: evmSend(body.params.transaction) } } };
  }
  const type = u.includes("sol") ? "pol-sol" : "pol-evm";
  return { json: { additional_signers: w.signers ?? [{ signer_id: "quorum", override_policy_ids: [type] }] } };
}

function evmSend(tx) {
  w.sent.push(tx);
  const hash = `0xhash${w.sent.length}`;
  const logs = [];
  if (tx.data.startsWith("0x095ea7b3")) w.allowance = BigInt(`0x${tx.data.slice(74)}`);
  else if (tx.data.startsWith("0x23b872dd")) {
    const amount = BigInt(`0x${tx.data.slice(138)}`);
    w.drawn = (w.drawn ?? 0n) + amount;
    w.own -= amount;
    w.allowed -= amount;
    w.balances[tx.to.toLowerCase()] += amount;
    logs.push({ address: tx.to, topics: [TRANSFER, `0x${tx.data.slice(10, 74)}`, `0x${tx.data.slice(74, 138)}`], data: hex(amount) });
  }
  else {
    const [from, to] = [`0x${tx.data.slice(34, 74)}`, `0x${tx.data.slice(98, 138)}`];
    const amount = w.allowance;
    w.balances[from] -= amount;
    w.balances[to] = (w.balances[to] ?? 0n) + amount * w.rate;
    logs.push({ address: from, topics: [TRANSFER, pad(EVM.address), pad("0x99")], data: hex(amount) }, { address: to, topics: [TRANSFER, pad("0x99"), pad(EVM.address)], data: hex(amount * w.rate) });
  }
  w.receipts[hash] = { status: "0x1", logs };
  return hash;
}
function evmRpc({ method, params }) {
  if (method === "eth_getBalance") return hex(w.native);
  if (method === "eth_getTransactionReceipt") return w.noReceipt ? null : (w.receipts[params[0]] ?? null);
  const { to, data } = params[0];
  if (data.startsWith("0x313ce567")) return hex(to.toLowerCase() === TOKEN.toLowerCase() ? 6 : CHAINS.base.usdcDecimals);
  const owner = `0x${data.slice(34, 74)}`;
  if (data.startsWith("0xdd62ed3e")) return hex(owner === OWN ? (w.allowed ?? 0n) : w.allowance);
  if (owner === OWN) return hex(w.own ?? 0n);
  return hex(w.balances[to.toLowerCase()] ?? 0n);
}
function solRpc({ method }) {
  if (method === "getLatestBlockhash") return { value: { blockhash: "hash", lastValidBlockHeight: 9 } };
  if (method === "getAccountInfo") return { value: w.account ?? null };
  if (method === "getBalance") return { value: 50_000_000 };
  if (method === "getTokenSupply") return { value: { decimals: 5 } };
  if (method === "getMultipleAccounts") return { value: [{ data: { parsed: { info: { tokenAmount: { amount: RECORDED.inAmount } } } } }, null] };
  const row = (mint, amount) => ({ owner: SOL.address, mint, uiTokenAmount: { amount: String(amount) } });
  return { meta: { err: null, preTokenBalances: [row(RECORDED.inputMint, RECORDED.inAmount)], postTokenBalances: [row(RECORDED.outputMint, 500_000_000)] } };
}

const LIVE = { trading_mode: "live", trade_authority: "auto", risk_level: 90, trading_wallet: { evm: EVM, solana: SOL, backup: true } };
async function user(extra = {}) {
  const d = crypto.randomUUID().replace(/-/g, "");
  await putSettings(d, { ...LIVE, ...extra });
  return invite(d);
}
const plan = (o = {}) => ({ symbol: "BRETT", chain: "base", venue: "dex", side: "BUY", token_mint: TOKEN, qty: 40, notional_usd: 20, limit_price: 0.5, stop_loss: 0.45, take_profit: 0.6, confidence: 0.9, model_basis: "rules", mode: "live", ...o });
const mine = async (d) => (await findRows("orders", { device_id: d }, { limit: 50 }));

test("buys through the router for exactly the approved amount and books what the chain says", async () => {
  const d = await user();
  const o = await executeOrder(d, plan());
  assert.equal(o.status, "filled_live", o.note);
  assert.equal(w.sent.length, 2);
  assert.equal(w.sent[0].to, CHAINS.base.usdc);
  assert.equal(w.sent[0].data, `0x095ea7b3${pad(EVM_ROUTER).slice(2)}${pad(hex(20_000_000)).slice(2)}`);
  assert.equal(w.sent[1].to, EVM_ROUTER);
  assert.ok(w.sent.every((t) => t.value === "0x0" && t.chain_id === 8453));
  assert.deepEqual([o.qty, o.qty_raw, o.notional_usd, o.filled_price], [40, "40000000", 20, 0.5]);
  assert.ok(Date.parse(o.due_at) > Date.now());
});

test("a stop loss really sells, once, and books the money received", async () => {
  const d = await user();
  await executeOrder(d, plan());
  w.rate = 1n;
  w.allowance = 0n;
  const before = w.sent.length;
  // Other tests' positions share this ledger, so only this user's price falls.
  const priceOf = async (o) => (o.device_id === d ? 0.4 : 0.5);
  await Promise.all([managePositions({ priceOf }), managePositions({ priceOf })]);
  const [o] = await mine(d);
  assert.equal(o.status, "settled", o.note);
  assert.equal(o.pnl_usd, 20, "40 USDC received for 20 paid");
  assert.match(o.note, /stop loss/);
  assert.equal(w.sent.length - before, 2, "one approval and one sale");
});

test("positions are left alone in range, and never marked to market as if sold", async () => {
  const d = await user();
  const o = await executeOrder(d, plan());
  await updateRow("orders", o.id, { due_at: new Date(0).toISOString() });
  assert.equal(await settleOrders(d, async () => 1), 0);
  await updateRow("orders", o.id, { due_at: null });
  await managePositions({ priceOf: async () => 0.5 });
  assert.equal((await mine(d))[0].status, "filled_live");
  assert.match(exitReason({ take_profit: 0.6 }, 0.61), /target/);
  assert.match(exitReason({ due_at: new Date(0).toISOString() }, null), /holding time/);
  assert.equal(exitReason({ stop_loss: 0.4 }, null), null, "a missing price is not a price of zero");
});

test("nothing is spent when a check fails", async () => {
  const refusals = [
    [/could not|unexpected contract/, () => (w.router = "0x2222222222222222222222222222222222222222")],
    [/lose/, () => (w.usdOut = "15")],
    [/does not match/, () => (w.recipient = "0x3333333333333333333333333333333333333333"), 1],
    [/not enough USDC/, () => (w.balances[CHAINS.base.usdc.toLowerCase()] = 1n)],
    [/network fees/, () => (w.native = 0n)],
    [/bought but not sold/, () => (w.risk = { ...SAFE, is_honeypot: "1" })],
    [/could not be safety-checked/, () => (w.risk = undefined)],
  ];
  for (const [why, breakIt, approvals = 0] of refusals) {
    const reset = { ...w, balances: { ...w.balances } };
    const d = await user();
    breakIt();
    const o = await executeOrder(d, plan());
    assert.match(o.note, why);
    assert.ok(["blocked", "live_failed"].includes(o.status));
    assert.equal(w.sent.length, approvals);
    w = { ...reset, sent: [], allowance: 0n };
  }
});

test("refused without a wallet, an address, permission, or with the server switch off", async () => {
  assert.match((await executeOrder(await user({ trading_wallet: undefined }), plan())).note, /set up your Beast wallet/);
  assert.match((await executeOrder(await user(), plan({ token_mint: null }))).note, /no contract address/);
  assert.match((await executeOrder(await user({ trade_authority: "approve" }), plan())).note, /nobody confirmed/);
  assert.match((await executeOrder(await user({ trading_mode: "paper" }), plan(), { confirmedByUser: true })).note, /real money must be switched on/);
  process.env.LIVE_TRADING_ENABLED = "false";
  assert.equal((await executeOrder(await user(), plan())).status, "queued_live");
  assert.equal(w.sent.length, 0);
});

test("the daily limit holds even when trades arrive together", async () => {
  const d = await user({ onchain_daily_usd: 30 });
  const [a, b] = await Promise.all([executeOrder(d, plan()), executeOrder(d, plan({ token_mint: "0x4444444444444444444444444444444444444444" }))]);
  assert.ok([a, b].filter((o) => o.status === "filled_live").length <= 1);
  assert.ok([a, b].some((o) => /daily limit/.test(o.note)));
});

test("the app does not buy a coin twice on its own, and cannot sell what it does not hold", async () => {
  const d = await user();
  assert.match((await executeOrder(d, plan({ side: "SELL" }))).note, /does not hold/);
  await executeOrder(d, plan());
  assert.match((await executeOrder(d, plan())).note, /already hold/);
  w.allowance = 0n;
  const sold = await executeOrder(d, plan({ side: "SELL" }));
  assert.equal(sold.status, "settled", sold.note);
});

test("an unanswered send is never retried, and is settled from the wallet's real balance", async () => {
  const d = await user();
  w.allowance = 20_000_000n; // straight to the swap
  w.privyDown = true;
  const o = await executeOrder(d, plan());
  assert.equal(o.status, "submitted_live");
  w.privyDown = false;
  await managePositions({ priceOf: async () => 0.5 });
  assert.equal((await mine(d))[0].status, "submitted_live", "too early to decide");
  // It had gone through after all.
  w.balances[TOKEN.toLowerCase()] = 40_000_000n;
  await updateRow("orders", o.id, { created_at: new Date(Date.now() - 3600_000).toISOString() });
  await managePositions({ priceOf: async () => 0.5 });
  const [row] = await mine(d);
  assert.deepEqual([row.status, row.qty_raw], ["filled_live", "40000000"]);
  assert.equal(w.sent.length, 0);
});

test("a disconnected wallet cannot be traded, and a failed sale is retried later", async () => {
  const d = await user();
  await executeOrder(d, plan());
  await putSettings(d, { ...LIVE, trading_wallet: undefined });
  await managePositions({ priceOf: async () => 0.1 });
  const [o] = await mine(d);
  assert.equal(o.status, "filled_live");
  assert.match(o.note, /disconnected/);
});

test("Solana: checks the transaction, and finds the result even when the reply is lost", async () => {
  const d = await user();
  w.risk = {};
  w.executeFails = true;
  const o = await executeOrder(d, plan({ chain: "solana", symbol: "BONK", token_mint: RECORDED.outputMint, notional_usd: Number(RECORDED.inAmount) / 1e6 }));
  assert.equal(o.status, "filled_live", o.note);
  assert.equal(o.venue_order_id, w.solSigned[0]);
  assert.equal(o.qty, 5000);
  assert.throws(() => checkSolana(RECORDED.transaction, { address: "someone-else" }), /does not match/);
  // The same swap with one program swapped for another must not be signed.
  const tx = Buffer.from(RECORDED.transaction, "base64");
  const jup = readTransaction(RECORDED.transaction).instructions.find((i) => i.program.startsWith("JUP")).program;
  for (let i = 0; i < tx.length - 32; i++) if (base58(tx.subarray(i, i + 32)) === jup) tx[i + 5] ^= 1;
  assert.throws(() => checkSolana(tx.toString("base64"), SOL), /does not match/);
});

const post0 = (...a) => ask(...a);
test("connecting proves the user, the wallet and the exact permission", async () => {
  const token = (claims = {}, opts = {}) => jwt.sign({ sid: "s", ...claims }, identity.privateKey, { algorithm: "ES256", keyid: "k1", issuer: "privy.io", audience: "app", subject: "did:privy:1", expiresIn: 60, ...opts });
  const wallet = (chain_type, x) => ({ type: "wallet", chain_type, wallet_client_type: "privy", wallet_index: 0, ...x });
  w.accounts = [wallet("ethereum", EVM), wallet("solana", SOL), { type: "telegram", telegram_user_id: "42" }];
  for (const path of ["rules", "connect"]) assert.match((await post0("tg:42", `/wallet/${path}`, { accessToken: token() })).body.error, /invited testers/);
  await invite("tg:42");
  await invite("tg:7");
  const post = async (device, path, body, method = "POST") => {
    const r = await realFetch(`${base}/api${path}`, { method, headers: { "content-type": "application/json", authorization: `Bearer ${issueToken(device)}` }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  assert.equal((await post("tg:42", "/wallet/connect", { accessToken: token({}, { audience: "other-app" }) })).status, 401);
  assert.equal((await post("tg:42", "/wallet/connect", { accessToken: "nonsense" })).status, 401);
  assert.equal((await post("tg:7", "/wallet/connect", { accessToken: token() })).status, 403);
  assert.equal((await post("tg:42", "/wallet/connect", { accessToken: token() })).status, 409, "the rules come first");
  const rules = await post("tg:42", "/wallet/rules", { accessToken: token() });
  assert.deepEqual(rules.body.policies, { solana: "pol-sol", ethereum: "pol-evm" }, rules.body.error);
  await post("tg:42", "/wallet/rules", { accessToken: token() });
  assert.equal(w.policies.length, 2, "made once, then reused");
  assert.ok(w.policies.every((p) => p.owner_id === "rules-owner" && p.rules.every((r) => r.name.length <= 50)));
  for (const signers of [[], [{ signer_id: "quorum", override_policy_ids: [] }], [{ signer_id: "quorum", override_policy_ids: ["loose-policy"] }]]) {
    w.signers = signers;
    assert.equal((await post("tg:42", "/wallet/connect", { accessToken: token() })).status, 409);
  }
  w.signers = undefined;
  const ok = await post("tg:42", "/wallet/connect", { accessToken: token() });
  assert.equal(ok.status, 200, ok.body.error);
  assert.equal(ok.body.wallet.evm, EVM.address);

  assert.equal(ok.body.wallet.backup, false);
  w.accounts.push({ type: "email", address: "someone@example.com" });
  assert.equal((await post("tg:42", "/wallet/backup", { accessToken: token() })).body.wallet.backup, true);
  assert.ok(!JSON.stringify(await getSettings("tg:42")).includes("example.com"), "only the fact is kept");
  w.accounts.pop();
  assert.equal((await post("tg:42", "/wallet/backup", { accessToken: token() })).body.wallet.backup, false, "and it is checked again each time");

  const view = await post("tg:42", "/wallet", undefined, "GET");
  assert.equal(view.body.connected, true);
  assert.ok(!JSON.stringify(view.body).includes("secret") && !JSON.stringify(view.body).includes("wallet-auth"));
  const seen = await post("tg:7", "/wallet/balances", { solana: SOL.address, evm: EVM.address });
  assert.deepEqual(seen.body.find((b) => b.chain === "base"), { chain: "base", usdc: 200, usdt: 0, native: 0.1, ready: true });
  assert.equal((await post("tg:7", "/wallet/balances", { evm: "0xnot-an-address" })).body[0].usdc, null);
  const transfer = (to = SOL.address) => post("tg:42", "/wallet/solana-transfer", { to });
  assert.deepEqual((await transfer()).body, { blockhash: "hash", lastValidBlockHeight: 9 });
  assert.equal((await transfer(EVM.address)).status, 400);
  w.account = { owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", executable: false };
  assert.match((await transfer()).body.error, /not a wallet address/);
  assert.equal((await post("tg:42", "/wallet/limit", { daily_limit_usd: 1e9 }, "PUT")).status, 400);

  const row = await insertRow("orders", { device_id: "tg:99", symbol: "TEST", qty: 1, notional_usd: 20, mode: "live", venue: "dex", status: "filled_live", chain: "base", side: "BUY", token_mint: TOKEN, qty_raw: "1" });
  assert.equal((await post("tg:42", `/wallet/positions/${row.id}/sell`)).status, 404, "another user's position");
  assert.equal((await post("tg:42", "/wallet/disconnect")).body.wallet.connected, false);
  assert.equal((await getSettings("tg:42")).trading_wallet, undefined);
});

test("confirming a proposal places it once, and not after the price has moved", async () => {
  const d = await user({ trade_authority: "approve" });
  const add = () => insertRow("proposals", buildProposal({ ...plan(), device_id: d }));
  const at = (price_usd) => ({ snapshotFn: async () => ({ price_usd }) });
  const p = await add();
  const both = await Promise.all([confirmProposal(d, p.id, at(0.5)), confirmProposal(d, p.id, at(0.5))]);
  assert.equal(both.filter((r) => r.order?.status === "filled_live").length, 1);
  assert.equal(both.filter((r) => r.status === 409).length, 1);
  assert.match((await confirmProposal(d, (await add()).id, at(0.6))).error, /price has moved/);
  assert.equal((await confirmProposal("someone-else", (await add()).id, at(0.5))).status, 409);
  const poor = await add();
  w.native = 0n;
  assert.match((await confirmProposal(d, poor.id, at(0.5))).error, /network fees/);
  assert.equal((await findRows("proposals", { id: poor.id }))[0].status, "pending_signature", "can be tried again");
});

test("the permission allows swaps and nothing else", () => {
  const mine = policiesFor({ evm: EVM.address, solana: SOL.address });
  assert.ok(!/personal_sign|signMessage|exportPrivateKey|"\*"/.test(JSON.stringify(mine)));
  // Money may only ever move into this person's own Beast wallet.
  const moves = Object.values(mine).flatMap((p) => p.rules).filter((r) => /transfer/i.test(JSON.stringify(r)));
  assert.equal(moves.length, 2);
  const limit = (r, field) => r.conditions.find((c) => c.field === field);
  assert.deepEqual([limit(moves[0], "transferFrom.to").operator, limit(moves[0], "transferFrom.to").value], ["eq", EVM.address]);
  assert.deepEqual([limit(moves[1], "TransferChecked.destination").operator, limit(moves[1], "TransferChecked.destination").value], ["eq", tokenAccount(SOL.address, CHAINS.solana.usdc)]);
  assert.ok(Object.values(mine).every((p) => p.rules.every((r) => r.action === "ALLOW" && r.conditions.length)));
  assert.equal(canonical({ b: 1, a: [undefined, { d: null, c: "é" }] }), '{"a":[null,{"c":"é","d":null}],"b":1}');
  assert.ok(signRequest({ method: "POST", url: "u", body: {}, headers: {} }).length > 60);
  assert.deepEqual([toRaw(20, 18), toRaw(0.1, 6), toRaw(NaN, 6), toRaw(-1, 6)], [20n * 10n ** 18n, 100_000n, 0n, 0n]);
});

test("token checks explain why a coin is unsafe", () => {
  assert.deepEqual(tokenRisks("evm", SAFE), []);
  assert.match(tokenRisks("evm", { ...SAFE, sell_tax: "0.3" })[0], /30% when selling/);
  assert.equal(tokenRisks("evm", { is_open_source: "1" }).length, 2, "unknown fees are a risk");
  assert.deepEqual(tokenRisks("evm", { is_open_source: "1", is_in_cex: { listed: "1" } }), []);
  assert.match(tokenRisks("solana", { freezable: { status: "1" } })[0], /freeze/);
});

const ask = async (device, path, body, method = "POST") => {
  const r = await realFetch(`${base}/api${path}`, { method, headers: { "content-type": "application/json", ...(device ? { authorization: `Bearer ${issueToken(device)}` } : {}) }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};

test("linking a wallet counts only once the chain shows the allowance, and the pass opens nothing else", async () => {
  const d = await user();
  assert.equal((await ask(d, "/wallet/link", { chain: "base", cap_usd: 1 })).status, 400);
  assert.equal((await ask(d, "/wallet/link", { chain: "doge", cap_usd: 50 })).status, 400);
  assert.equal((await ask(await user({ trading_wallet: undefined }), "/wallet/link", { chain: "base", cap_usd: 50 })).status, 409);
  const { token } = (await ask(d, "/wallet/link", { chain: "base", cap_usd: 50 })).body;
  const asSession = await realFetch(`${base}/api/settings`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(asSession.status, 401, "a link pass is not a sign-in");
  assert.equal((await ask(null, "/link/prepare", { token: issueToken(d) })).status, 401, "and a sign-in is not a link pass");
  assert.ok(!Buffer.from(token.split(".").at(-1), "hex").toString("latin1").includes(d), "the pass does not show whose it is");
  const real = Date.now;
  Date.now = () => real() + 16 * 60_000;
  const late = await ask(null, "/link/prepare", { token });
  Date.now = real;
  assert.equal(late.status, 401, "it runs out");

  w.own = 80_000_000n;
  w.allowed = 0n;
  const about = (await ask(null, "/link/prepare", { token })).body;
  assert.deepEqual([about.spender, about.cap_usd, about.chain.id], [EVM.address, 50, 8453]);
  const ready = (await ask(null, "/link/prepare", { token, owner: OWN })).body;
  assert.deepEqual([ready.usdc, ready.cap_raw, ready.fees_raw], [80, "50000000", "0"]);
  w.native = 0n;
  assert.ok(BigInt((await ask(null, "/link/prepare", { token, owner: OWN })).body.fees_raw) > 0n, "an empty Beast wallet is topped up for fees");
  w.native = 10n ** 17n;
  assert.equal((await ask(null, "/link/prepare", { token, owner: EVM.address })).status, 400, "not the Beast wallet itself");

  assert.equal((await ask(null, "/link/confirm", { token, owner: OWN })).body.done, false);
  assert.equal((await getSettings(d)).linked_wallets, undefined);
  w.allowed = 50_000_000n;
  assert.equal((await ask(null, "/link/confirm", { token, owner: OWN })).body.done, true);
  const view = (await ask(d, "/wallet", undefined, "GET")).body;
  assert.deepEqual(view.linked.map((l) => [l.chain, l.address, l.usdc, l.allowed_usd, l.usable_usd]), [["base", OWN, 80, 50, 50]]);

  // Taking it back: the owner sets the allowance to nothing, then the link goes.
  const off = (await ask(d, "/wallet/link", { chain: "base", cap_usd: 0 })).body.token;
  assert.equal((await ask(null, "/link/confirm", { token: off, owner: OWN })).body.done, false);
  w.allowed = 0n;
  assert.equal((await ask(null, "/link/confirm", { token: off, owner: OWN })).body.done, true);
  assert.deepEqual((await getSettings(d)).linked_wallets, []);
});

test("a purchase draws only what is missing from the linked wallet, and stays inside the allowance", async () => {
  const linked = { linked_wallets: [{ chain: "base", address: OWN, cap_usd: 50, linked_at: "now" }] };
  const usdc = CHAINS.base.usdc.toLowerCase();
  w.balances[usdc] = 5_000_000n;
  w.own = 180_000_000n; // one trade may use a tenth of everything
  w.allowed = 50_000_000n;
  const o = await executeOrder(await user(linked), plan());
  assert.equal(o.status, "filled_live", o.note);
  assert.equal(w.drawn, 15_000_000n, "$5 was already there, so $15 was drawn");
  assert.equal(w.sent[0].to, CHAINS.base.usdc);
  assert.equal(w.sent[0].data.slice(74, 138), pad(EVM.address).slice(2), "into the Beast wallet");

  for (const [own, allowed, why] of [[80_000_000n, 2_000_000n, /nearly used up/], [80_000_000n, 0n, /used up, or you removed it/], [1_000_000n, 50_000_000n, /linked wallet has \$1\.00/]]) {
    Object.assign(w, { own, allowed, drawn: 0n, sent: [] });
    w.balances[usdc] = 0n;
    const no = await executeOrder(await user(linked), plan());
    assert.equal(no.status, "live_failed");
    assert.match(no.note, why);
    assert.equal(w.sent.length, 0, "nothing moved");
  }
  Object.assign(w, { own: 80_000_000n, allowed: 50_000_000n, noReceipt: true });
});

test("the Solana draw is one token transfer that only the Beast wallet signs", () => {
  const own = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
  const t = readTransaction(drawTransaction({ owner: own, wallet: SOL.address, amount: 15_000_000n, blockhash: own }));
  assert.deepEqual([t.payer, t.signers, t.instructions.length, t.instructions[0].program], [SOL.address, 1, 1, TOKEN_PROGRAM]);
  assert.deepEqual([t.instructions[0].data[0], t.instructions[0].data.readBigUInt64LE(1), t.instructions[0].data[9]], [12, 15_000_000n, 6]);
});

test("the app still gets dollars while the currency service is down", async () => {
  const r = await ask(null, "/fx", undefined, "GET");
  assert.equal(r.status, 200);
  assert.equal(r.body.rates.USD, 1);
});
