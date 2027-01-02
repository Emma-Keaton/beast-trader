import test from "node:test";
import assert from "node:assert/strict";
import { config } from "../src/config.js";
import { ENOUGH_USD, arbitrageSetup, usualGaps } from "../src/services/arbsetup.js";
import { makeKey, permissions, readCredentials, tidySecret } from "../src/services/exchange.js";
import { readFunds } from "../src/services/funds.js";
import { putSettings } from "../src/store.js";

Object.assign(config.privy, { appId: "app", appSecret: "s", authorizationKey: "k", signerId: "q", policyOwnerId: "o" });
const key = { apiKey: "k", apiSecret: "s" };
const WALLET = { solana: { id: "a", address: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM" }, evm: { id: "b", address: "0x1111111111111111111111111111111111111111" } };
const empty = ["solana", "base", "arbitrum", "bsc", "polygon", "avalanche", "ethereum"];
const world = (o = {}) => ({
  pricesOf: async (id) => ({ SOL: id === "okx" ? 101 : 100, ETH: 2000 }),
  balanceOf: async (_d, id) => ({ okx: { ok: true, balances: [{ asset: "USDT", free: 40, total: 50 }, { asset: "SOL", free: 1, total: 1 }, { asset: "ODD", free: 7, total: 7 }] }, kucoin: { ok: false } })[id],
  walletOf: async () => empty.map((chain) => ({ chain, usdc: chain === "base" ? 30 : 0, native: chain === "base" ? 0.01 : 0 })),
  linkedOf: async () => [{ chain: "solana", label: "Solana", address: "own", usdc: 200, native: 2, native_symbol: "SOL", allowed_usd: 75, usable_usd: 75 }],
  ...o,
});

test("every account is added up once, and one that can't be read is named", async () => {
  const settings = { exchanges: { okx: key, kucoin: key, bybit: { apiKey: "half" } }, exchange_id: "okx", trading_wallet: WALLET };
  const f = await readFunds("nobody", settings, world());
  // OKX 50 + 101. Trading wallet 30 + 20. Linked 200 + 200.
  assert.equal(f.total_usd, 601);
  assert.equal(f.free_usd, 40 + 30 + 75, "only dollars Beast may use count as free");
  assert.deepEqual(f.unread, ["KuCoin"]);
  assert.deepEqual(f.free, { cex: 40, dex: 105 });
  const okx = f.sources.find((s) => s.id === "okx");
  assert.deepEqual(okx.assets.map((a) => [a.symbol, a.value_usd]), [["SOL", 101], ["USDT", 50], ["ODD", null]], "a coin without a price is shown, not guessed");
  assert.ok(!f.sources.some((s) => s.id === "wallet:arbitrum"), "empty chains are left out");
  assert.ok(!JSON.stringify(f).includes("apiKey"));

  const blind = await readFunds("nobody", { exchanges: { kucoin: key }, exchange_id: "kucoin" }, world());
  assert.deepEqual([blind.total_usd, blind.free_usd, blind.connected, blind.free.cex, blind.free.dex], [null, null, true, null, undefined]);
  assert.equal((await readFunds("nobody", {}, world())).connected, false);
});

test("arbitrage set-up says what is still missing", async () => {
  const at = (id, usdt, coins = []) => ({ id, ok: true, free_usd: usdt, assets: coins.map(([symbol, value_usd]) => ({ symbol, value_usd })) });
  const look = async (sources, settings = {}) => {
    const id = `setup-${Math.random()}`;
    await putSettings(id, settings);
    return arbitrageSetup(id, { fundsOf: async () => ({ sources }) });
  };
  const none = await look([at("coinbase", 500)]);
  assert.deepEqual(none.steps, { exchanges: false, dollars: false, coins: false, automatic: false, proven: false });
  const same = await look([at("okx", 100, [["SOL", 80]]), at("kucoin", 0)]);
  assert.deepEqual([same.steps.exchanges, same.steps.dollars, same.steps.coins], [true, true, false], "the coin has to be on the other exchange");
  const good = await look([at("okx", 100), at("kucoin", 0, [["SOL", ENOUGH_USD], ["DUST", 1]])], { trading_mode: "live", trade_authority: "auto" });
  assert.deepEqual([good.steps.coins, good.steps.automatic, good.ready], [true, true, false]);
  assert.deepEqual(good.exchanges.find((e) => e.id === "kucoin").coins, [{ symbol: "SOL", value_usd: ENOUGH_USD }]);

  const t = (symbol, buy, sell) => ({ symbol, evidence: { route: { buy, sell } } });
  const gaps = [t("A", "okx", "kucoin"), t("A", "bybit", "kucoin"), t("B", "okx", "kucoin"), { symbol: "C", evidence: null }];
  assert.deepEqual(usualGaps(gaps).map((g) => [g.symbol, g.sell, g.times, g.buy_names]), [["A", "kucoin", 2, ["OKX", "Bybit"]], ["B", "kucoin", 1, ["OKX"]]]);
  assert.equal(usualGaps(gaps, ["okx", "kucoin"])[0].times, 1, "only between the exchanges they have");
});

test("a key made here signs for Binance, and the secret half stays", async () => {
  const id = "key-maker";
  await putSettings(id, {});
  const { public_key } = await makeKey(id, "binance");
  assert.match(public_key, /^-----BEGIN PUBLIC KEY-----\n/);
  assert.equal((await makeKey(id, "binance")).public_key, public_key, "asking twice gives the same one");
  const { default: ccxt } = await import("ccxt");
  const { getSettings } = await import("../src/store.js");
  const s = await getSettings(id);
  assert.ok(!JSON.stringify(s).includes("PRIVATE"), "stored encrypted");
  await putSettings(id, { exchanges: { binance: { apiKey: s.exchange_keys.binance, apiSecret: s.exchange_keys.binance } } });
  const { secret } = await readCredentials(id, "binance");
  const ex = new ccxt.binance({ apiKey: "name", secret });
  const url = new URL(ex.sign("account", ["private"], "GET", {}).url);
  const { verify, createPublicKey } = await import("node:crypto");
  const signature = Buffer.from(url.searchParams.get("signature").replaceAll(" ", "+"), "base64");
  const signed = url.search.slice(1).split("&signature=")[0];
  assert.ok(verify(null, Buffer.from(signed), createPublicKey(public_key), signature), "Binance could check this signature");
});

test("a multi-line key survives a one-line box, and permissions are read", async () => {
  const pem = "-----BEGIN EC PRIVATE KEY-----\nQUJD\n-----END EC PRIVATE KEY-----";
  assert.equal(tidySecret(pem.replaceAll("\n", " ")), pem);
  assert.equal(tidySecret(pem.replaceAll("\n", "\\n")), pem);
  assert.equal(tidySecret(pem.replaceAll("\n", "")), pem);
  assert.equal(tidySecret("plain-secret"), "plain-secret");
  assert.deepEqual(await permissions({ sapiGetAccountApiRestrictions: async () => ({ enableSpotAndMarginTrading: false, enableWithdrawals: false }) }, "binance"), { can_trade: false, can_withdraw: false });
  assert.deepEqual(await permissions({ privateGetAccountConfig: async () => ({ data: [{ perm: "read_only,trade" }] }) }, "okx"), { can_trade: true, can_withdraw: false });
  assert.deepEqual(await permissions({ privateGetV5UserQueryApi: async () => ({ result: { readOnly: 1, permissions: { Spot: ["SpotTrade"], Wallet: [] } } }) }, "bybit"), { can_trade: false, can_withdraw: false });
  assert.deepEqual(await permissions({}, "kraken"), { can_trade: null, can_withdraw: null });
});
