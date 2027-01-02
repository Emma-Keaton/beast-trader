/**
 * Everything a person owns where this app can see it: every connected exchange,
 * the Beast wallet on every chain, and wallets they linked.
 *
 * This is the only place balances are added up, so every page shows the same
 * total. Each coin is counted where it lies, so a coin Beast bought is counted
 * once. An account that can't be read is named and left out, never guessed.
 */
import { getJSON } from "../core/http.js";
import { everyRow } from "../store.js";
import { venueTickers } from "./arbitrage.js";
import { listedCoins } from "./bars.js";
import { cache } from "./data.js";
import { SUPPORTED_EXCHANGES, fetchBalance } from "./exchange.js";
import { isStable } from "./movers.js";
import { CHAINS } from "./onchain/chains.js";
import { linkedBalances } from "./onchain/linked.js";
import { balances, walletConnected, walletFor } from "./onchain/wallet.js";

const cents = (n) => Number(n.toFixed(2));
const DOLLARS = new Set(["USD", "USDT", "USDC"]);
const sum = (rows, f) => rows.reduce((t, r) => t + (f(r) || 0), 0);

/** What coins cost on one exchange, or on Binance for exchanges without an open price list. */
export async function pricesOn(id) {
  const own = await cache.fetch(`prices:${id}`, async () => Object.fromEntries((await venueTickers(id)).filter((t) => t.bid > 0).map((t) => [t.symbol, t.bid])), 60_000).catch(() => null);
  if (own) return own;
  return cache.fetch("prices:all", async () => {
    const rows = await getJSON("https://data-api.binance.vision/api/v3/ticker/price", { timeoutMs: 8000, retries: 1 });
    return Object.fromEntries(rows.filter((r) => r.symbol.endsWith("USDT")).map((r) => [r.symbol.slice(0, -4), Number(r.price)]));
  }, 60_000).catch(async () => Object.fromEntries(Object.entries(await listedCoins().catch(() => ({}))).map(([s, c]) => [s, c.price])));
}

/** One coin with its worth in dollars. `value_usd` is null when there is no price for it. */
function asset(symbol, amount, price) {
  const p = DOLLARS.has(symbol) ? 1 : (price ?? (isStable(symbol) ? 1 : null));
  return { symbol, amount, value_usd: p > 0 ? cents(amount * p) : null };
}
const bigFirst = (rows) => rows.sort((a, b) => (b.value_usd ?? -1) - (a.value_usd ?? -1));

/** @param s what was read: `{ assets, free_usd }`, or null when it could not be */
function source(about, s) {
  if (!s) return { ...about, ok: false, total_usd: null, free_usd: null, assets: [] };
  const assets = bigFirst(s.assets.filter((a) => a.amount > 0));
  return { ...about, ok: true, total_usd: cents(sum(assets, (a) => a.value_usd)), free_usd: cents(s.free_usd), assets };
}

async function onExchange(deviceId, id, { balanceOf, pricesOf }) {
  const about = { id, kind: "exchange", label: SUPPORTED_EXCHANGES.find((e) => e.id === id)?.label ?? id, address: null };
  const [b, prices] = await Promise.all([balanceOf(deviceId, id).catch(() => null), pricesOf(id).catch(() => ({}))]);
  if (!b?.ok) return source(about, null);
  // USDT is what trades on an exchange are paid with, so only that is free to use.
  return source(about, { free_usd: b.balances.find((x) => x.asset === "USDT")?.free ?? 0, assets: b.balances.map((x) => asset(x.asset, x.total, prices[x.asset])) });
}

/** The Beast wallet, one entry per chain that holds something or can't be read. */
async function inTradingWallet(settings, held, { prices, priceOf, walletOf }) {
  const rows = await walletOf({ solana: walletFor(settings, "solana").address, evm: walletFor(settings, "base").address });
  return (await Promise.all(rows.map(async (r) => {
    const c = CHAINS[r.chain];
    const about = { id: `wallet:${r.chain}`, kind: "wallet", label: `Beast wallet on ${c.label}`, address: walletFor(settings, r.chain).address, chain: r.chain };
    if (r.usdc === null || r.native === null) return source(about, null);
    const coins = await Promise.all(held.filter((o) => o.chain === r.chain).map(async (o) => {
      const price = await priceOf(o).catch(() => null);
      return { symbol: o.symbol, amount: Number(o.qty), value_usd: cents(price > 0 ? Number(o.qty) * price : Number(o.notional_usd)) };
    }));
    return source(about, { free_usd: r.usdc, assets: [asset("USDC", r.usdc), asset("USDT", r.usdt ?? 0), asset(c.native, r.native, prices[c.native]), ...coins] });
  }))).filter((s) => !s.ok || s.assets.length || s.chain === "solana");
}

async function inLinkedWallets(settings, { prices, linkedOf }) {
  return (await linkedOf(settings)).map((l) => {
    const about = { id: `linked:${l.chain}`, kind: "linked", label: `Your own wallet on ${l.label}`, address: l.address, chain: l.chain, allowed_usd: l.allowed_usd };
    if (l.usdc === null) return source(about, null);
    // The whole balance is theirs, but Beast may only use what they allowed.
    return source(about, { free_usd: l.usable_usd, assets: [asset("USDC", l.usdc), asset(l.native_symbol, l.native, prices[l.native_symbol])] });
  });
}

/** Read every account now. The last argument replaces the outside world in tests. */
export async function readFunds(deviceId, settings, { priceOf = async () => null, balanceOf = fetchBalance, pricesOf = pricesOn, walletOf = balances, linkedOf = linkedBalances } = {}) {
  const wallet = walletConnected(settings);
  const ids = Object.entries(settings.exchanges ?? {}).filter(([, x]) => x?.apiKey && x?.apiSecret).map(([id]) => id);
  const [prices, held] = wallet
    ? await Promise.all([pricesOf("binance").catch(() => ({})), Promise.all(["filled_live", "closing"].map((status) => everyRow("orders", { device_id: deviceId, mode: "live", venue: "dex", side: "BUY", status }))).then((r) => r.flat())])
    : [{}, []];
  const [exchanges, own, linked] = await Promise.all([
    Promise.all(ids.map((id) => onExchange(deviceId, id, { balanceOf, pricesOf }))),
    wallet ? inTradingWallet(settings, held, { prices, priceOf, walletOf }) : [],
    wallet ? inLinkedWallets(settings, { prices, linkedOf }) : [],
  ]);
  const sources = [...exchanges, ...own, ...linked];
  const read = sources.filter((s) => s.ok);
  // Both pages and limits ask how much can be spent where. Undefined: not connected. Null: not known.
  const freeIn = (rows) => (!rows.length ? undefined : rows.every((s) => !s.ok) ? null : cents(sum(rows, (s) => s.free_usd)));
  return {
    at: new Date().toISOString(),
    connected: sources.length > 0,
    total_usd: read.length ? cents(sum(read, (s) => s.total_usd)) : null,
    free_usd: read.length ? cents(sum(read, (s) => s.free_usd)) : null,
    unread: sources.filter((s) => !s.ok).map((s) => s.label),
    sources,
    // Coins are bought on the main exchange, whatever the others hold.
    free: { cex: freeIn(exchanges.filter((s) => s.id === settings.exchange_id)), dex: freeIn([...own, ...linked]) },
  };
}

/** The same, asked for at most once a minute. What is connected or held changing counts as new. */
export function funds(deviceId, settings, { held = "", fresh = false, priceOf } = {}) {
  const parts = [Object.keys(settings.exchanges ?? {}), settings.exchange_id, settings.trading_wallet?.connected_at, (settings.linked_wallets ?? []).map((l) => l.chain + l.linked_at), held];
  // A forced look is still limited, so a finger on Refresh can't use up an exchange's limits.
  return cache.fetch(`funds:${fresh ? "now:" : ""}${deviceId}:${JSON.stringify(parts)}`, () => readFunds(deviceId, settings, { priceOf }), fresh ? 8000 : 60_000);
}
