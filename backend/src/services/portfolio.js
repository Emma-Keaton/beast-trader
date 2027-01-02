/**
 * What a person has and how it is doing, in the same shape for practice and
 * real money, so the app can show both on the same screens.
 */
import { config } from "../config.js";
import { everyRow, getSettings } from "../store.js";
import { riskOf } from "./executor.js";
import { funds } from "./funds.js";
import { limitsFor } from "./gate.js";
import { guardView, perTradeUsd } from "./guard.js";
import { priceNow } from "./lab.js";
import { arbitrageOf, practiceAccount, practiceCash, priced, valueOf } from "./practiceAccount.js";

const money = (n) => Number(n.toFixed(2));
const sum = (rows, field) => rows.reduce((t, o) => t + (Number(o[field]) || 0), 0);
const modeOf = (settings) => (settings?.trading_mode === "live" ? "live" : "paper");

/** The most one trade may use, before looking at what is free. `total` is all the person's real money. */
export function maxTradeUsd(settings, venue, total) {
  const mode = modeOf(settings);
  const limit = limitsFor(settings ?? {}, mode, venue).maxOrderUsd;
  if (mode === "paper") return limit;
  return Math.min(limit, settings?.max_order_usd ?? Infinity, config.maxOrderUsd, Number.isFinite(total) ? perTradeUsd(total) : Infinity);
}

async function realAccount(deviceId, settings, { priceOf, fundsOf }) {
  const mine = (status) => everyRow("orders", { device_id: deviceId, mode: "live", side: "BUY", status });
  const [held, closing, done] = await Promise.all([mine("filled_live"), mine("closing"), mine("settled")]);
  // Buying or selling moves the balance, so it is read again whenever what is held changes.
  const all = await fundsOf(deviceId, settings, { held: [...held.map((o) => o.id), done.length].join(), priceOf });
  const rows = await priced([...held, ...closing], priceOf);
  const now = rows.filter((r) => r.price > 0).map((r) => valueOf(r.order, r.price));
  const tied = sum(rows.map((r) => r.order), "notional_usd");
  const running = sum(now, "pnl_usd");
  // Part sales book their result on the trade that is still open.
  const finished = sum(done, "pnl_usd") + sum(held, "pnl_usd");
  return {
    start_usd: null,
    since: null,
    connected: all.connected,
    // Everything in every account, coins Beast did not buy included.
    value_usd: all.total_usd,
    cash_usd: all.free_usd,
    unread: all.unread,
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
    free: all.free,
    guard: await guardView(deviceId, settings, all),
  };
}

export async function portfolio(deviceId, { priceOf = priceNow, fundsOf = funds } = {}) {
  const settings = (await getSettings(deviceId)) ?? {};
  const mode = modeOf(settings);
  const [account, risk] = await Promise.all([
    mode === "live" ? realAccount(deviceId, settings, { priceOf, fundsOf }) : practiceAccount(deviceId, { priceOf }),
    riskOf(deviceId, mode),
  ]);
  const { free, ...shown } = account;
  const most = (venue) => {
    const room = limitsFor(settings, mode, venue).maxTotalExposureUsd - risk.exposureUsd;
    const cash = mode === "live" ? (free[venue] ?? Infinity) : account.cash_usd;
    return Math.max(0, Math.floor(Math.min(maxTradeUsd(settings, venue, account.value_usd), room, cash) * 100) / 100);
  };
  return { mode, connected: true, ...shown, max_trade_usd: { cex: most("cex"), dex: most("dex") } };
}

export const tooSmall = (amount) => (typeof amount === "number" && amount >= 5 ? null : "The smallest trade is $5.");

/** Why an amount the person typed can't be used, or null. */
export async function amountProblem(deviceId, settings, amount, venue, { fundsOf = funds } = {}) {
  if (tooSmall(amount)) return tooSmall(amount);
  const total = modeOf(settings) === "live" ? (await fundsOf(deviceId, settings).catch(() => null))?.total_usd : undefined;
  const share = Number.isFinite(total) ? perTradeUsd(total) : Infinity;
  const most = maxTradeUsd(settings, venue, total);
  if (amount > most && most === share) return `One trade can use up to a tenth of your money, which is $${share.toFixed(2)} now.`;
  if (amount > most) return `Your trading rules allow up to $${most.toLocaleString("en-US", { maximumFractionDigits: 2 })} in one trade.`;
  if (modeOf(settings) === "paper" && amount > (await practiceCash(deviceId, settings))) return "You don't have that much practice money free.";
  return null;
}
