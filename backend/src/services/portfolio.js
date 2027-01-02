/**
 * What a person has and how it is doing, in the same shape for practice and
 * real money, so the app can show both on the same screens.
 */
import { config } from "../config.js";
import { everyRow, getSettings } from "../store.js";
import { cache } from "./data.js";
import { fetchBalance, readCredentials } from "./exchange.js";
import { riskOf } from "./executor.js";
import { limitsFor } from "./gate.js";
import { priceNow } from "./lab.js";
import { balances } from "./onchain/wallet.js";
import { arbitrageOf, practiceAccount, practiceCash, priced, valueOf } from "./practiceAccount.js";

const money = (n) => Number(n.toFixed(2));
const sum = (rows, field) => rows.reduce((t, o) => t + (Number(o[field]) || 0), 0);
const modeOf = (settings) => (settings?.trading_mode === "live" ? "live" : "paper");

/** The most one trade may use, before looking at what is free. */
export function maxTradeUsd(settings, venue) {
  const mode = modeOf(settings);
  const limit = limitsFor(settings ?? {}, mode, venue).maxOrderUsd;
  if (mode === "paper") return limit;
  return Math.min(limit, settings?.max_order_usd ?? Infinity, config.maxOrderUsd);
}

/** Dollars ready to spend on the exchange and in the trading wallet. Null means it could not be read, undefined not connected. */
async function realCash(deviceId, settings) {
  const id = settings.exchange_id;
  const wallet = settings.trading_wallet;
  // Arbitrage leaves dollars on several exchanges, so all of them belong to the balance.
  const rest = (await Promise.all(Object.keys(settings.exchanges ?? {}).filter((x) => x !== id).map(async (x) => ((await readCredentials(deviceId, x).catch(() => null)) ? x : null)))).filter(Boolean);
  const dollars = (x) => fetchBalance(deviceId, x).then((b) => (b.ok ? (b.balances.find((y) => y.asset === "USDT")?.free ?? 0) : null)).catch(() => null);
  const [others, exchange, onchain] = await Promise.all([
    Promise.all(rest.map(dollars)),
    id && settings.exchanges?.[id] ? dollars(id) : undefined,
    wallet?.solana || wallet?.evm
      ? balances(wallet).then((rows) => {
          const known = rows.filter((r) => r.usdc !== null);
          const expected = rows.filter((r) => (r.chain === "solana" ? wallet.solana : wallet.evm));
          return known.length < expected.length ? null : sum(known, "usdc");
        }).catch(() => null)
      : undefined,
  ]);
  return { exchange, wallet: onchain, others };
}

async function realAccount(deviceId, settings, { priceOf, cashOf }) {
  const mine = (status) => everyRow("orders", { device_id: deviceId, mode: "live", side: "BUY", status });
  const [held, closing, done] = await Promise.all([mine("filled_live"), mine("closing"), mine("settled")]);
  // Buying or selling moves the balance, so it is read again whenever what is held changes.
  const cash = await cashOf(deviceId, settings, [...held.map((o) => o.id), done.length].join());
  const rows = await priced([...held, ...closing], priceOf);
  const now = rows.filter((r) => r.price > 0).map((r) => valueOf(r.order, r.price));
  const tied = sum(rows.map((r) => r.order), "notional_usd");
  const running = sum(now, "pnl_usd");
  // Part sales book their result on the trade that is still open.
  const finished = sum(done, "pnl_usd") + sum(held, "pnl_usd");
  const free = [cash.exchange, cash.wallet, ...(cash.others ?? [])].filter((c) => c !== undefined);
  const known = free.length > 0 && !free.includes(null);
  const spendable = known ? free.reduce((a, b) => a + b, 0) : null;
  return {
    start_usd: null,
    since: null,
    connected: free.length > 0,
    value_usd: known ? money(spendable + tied + running) : null,
    cash_usd: known ? money(spendable) : null,
    in_trades_usd: money(tied + running),
    finished_usd: money(finished),
    open_usd: money(running),
    result_usd: money(finished + running),
    result_pct: null,
    finished: done.length,
    won: done.filter((o) => Number(o.pnl_usd) > 0).length,
    arbitrage: arbitrageOf(done),
    open: now,
    unpriced: rows.length - now.length,
    limits: null,
    free: { cex: cash.exchange, dex: cash.wallet },
  };
}

export async function portfolio(deviceId, { priceOf = priceNow, cashOf } = {}) {
  const settings = (await getSettings(deviceId)) ?? {};
  const mode = modeOf(settings);
  // Balances come from the exchange and the chains, so they are not asked for on every refresh.
  const saved = (id, s, held) => cache.fetch(`cash:${id}:${held}`, () => realCash(id, s), 60_000);
  const [account, risk] = await Promise.all([
    mode === "live" ? realAccount(deviceId, settings, { priceOf, cashOf: cashOf ?? saved }) : practiceAccount(deviceId, { priceOf }),
    riskOf(deviceId, mode),
  ]);
  const { free, ...shown } = account;
  const most = (venue) => {
    const room = limitsFor(settings, mode, venue).maxTotalExposureUsd - risk.exposureUsd;
    const cash = mode === "live" ? (free[venue] ?? Infinity) : account.cash_usd;
    return Math.max(0, Math.floor(Math.min(maxTradeUsd(settings, venue), room, cash) * 100) / 100);
  };
  return { mode, connected: true, ...shown, max_trade_usd: { cex: most("cex"), dex: most("dex") } };
}

export const tooSmall = (amount) => (typeof amount === "number" && amount >= 5 ? null : "The smallest trade is $5.");

/** Why an amount the person typed can't be used, or null. */
export async function amountProblem(deviceId, settings, amount, venue) {
  if (tooSmall(amount)) return tooSmall(amount);
  const most = maxTradeUsd(settings, venue);
  if (amount > most) return `Your trading rules allow up to $${most.toLocaleString("en-US", { maximumFractionDigits: 2 })} in one trade.`;
  if (modeOf(settings) === "paper" && amount > (await practiceCash(deviceId, settings))) return "You don't have that much practice money free.";
  return null;
}
