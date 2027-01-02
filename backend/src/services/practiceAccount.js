/**
 * The practice balance: pretend money with a real limit.
 *
 * Nothing is stored except where the account started. Everything else is added
 * up from the person's own practice trades, so it can never drift from them.
 */
import { config } from "../config.js";
import { costOf } from "../ml/lab/record.js";
import { editSettings, everyRow, getSettings } from "../store.js";
import { settleOrder } from "./executor.js";
import { priceNow } from "./lab.js";

export const PRACTICE = { start: 1000, min: 100, max: 100_000, minTrade: 5 };

const startOf = (settings) => Number(settings?.practice?.start_usd) || PRACTICE.start;
const money = (n) => Number(n.toFixed(2));
const sum = (rows, field) => rows.reduce((t, o) => t + (Number(o[field]) || 0), 0);

/** The part of the finished result that came from arbitrage. */
export const arbitrageOf = (done) => {
  const rows = done.filter((o) => o.venue === "arb");
  return { trades: rows.length, usd: money(sum(rows, "pnl_usd")) };
};

async function trades(deviceId, settings) {
  const since = settings?.practice?.since;
  const mine = (status, opts) => everyRow("orders", { device_id: deviceId, mode: "paper", status }, opts);
  const [open, done] = await Promise.all([mine("filled_paper"), mine("settled", since ? { since: ["settled_at", since] } : undefined)]);
  return { open, done, cash: startOf(settings) + sum(done, "pnl_usd") - sum(open, "notional_usd") };
}

/** Practice money not tied up in a trade. */
export async function practiceCash(deviceId, settings) {
  return (await trades(deviceId, settings ?? (await getSettings(deviceId)))).cash;
}

/**
 * How much bigger than the usual limits a practice account's are. Never grows
 * past a limit the person set by hand.
 */
export const practiceScale = (settings) => (settings?.own_max_order_usd == null ? Math.max(1, startOf(settings) / PRACTICE.start) : 1);

/**
 * The most one practice trade may use. It grows with the balance, so a large one
 * is worth having, and is at most a fifth of it, so a small one is not spent at once.
 * On-chain trades don't grow: a pool could never fill a big one at the price shown.
 */
export function practiceCap(capUsd, settings, onchain) {
  const start = startOf(settings);
  const base = Math.min(capUsd, config.maxOrderUsd);
  return Math.min(onchain ? base : base * practiceScale(settings), Math.max(10, start / 5));
}

/** What each open trade would make or lose if it ended now, after costs. */
export function valueOf(o, price) {
  const move = (o.side === "BUY" ? 1 : -1) * (price / Number(o.filled_price ?? o.limit_price) - 1) - costOf(o.venue);
  return { id: o.id, symbol: o.symbol, price, pnl_usd: money(Number(o.notional_usd) * move), pnl_pct: Number(move.toFixed(6)) };
}

/** Each coin is priced once, however many trades hold it. */
export async function priced(orders, priceOf) {
  const prices = new Map();
  for (const o of orders) {
    const key = `${o.venue}:${o.chain}:${o.token_mint ?? o.symbol}`;
    if (!prices.has(key)) prices.set(key, priceOf(o).catch(() => null));
  }
  return Promise.all(orders.map(async (o) => ({ order: o, price: await prices.get(`${o.venue}:${o.chain}:${o.token_mint ?? o.symbol}`) })));
}

export async function practiceAccount(deviceId, { priceOf = priceNow } = {}) {
  const settings = await getSettings(deviceId);
  const { open, done, cash } = await trades(deviceId, settings);
  const rows = await priced(open, priceOf);
  const now = rows.filter((r) => r.price > 0).map((r) => valueOf(r.order, r.price));
  const start = startOf(settings);
  const tied = sum(open, "notional_usd");
  const finished = sum(done, "pnl_usd");
  const running = sum(now, "pnl_usd");
  return {
    start_usd: start,
    since: settings?.practice?.since ?? null,
    value_usd: money(cash + tied + running),
    cash_usd: money(Math.max(0, cash)),
    in_trades_usd: money(tied + running),
    finished_usd: money(finished),
    open_usd: money(running),
    result_usd: money(finished + running),
    result_pct: Number(((finished + running) / start).toFixed(6)),
    finished: done.length,
    won: done.filter((o) => Number(o.pnl_usd) > 0).length,
    arbitrage: arbitrageOf(done),
    open: now,
    /** Open trades with no price right now. They count at what was paid. */
    unpriced: rows.length - now.length,
    limits: { min: PRACTICE.min, max: PRACTICE.max },
  };
}

/**
 * Start again with a new balance. Open practice trades are sold first, all or
 * none, or the new account would begin with coins it never paid for. Finished
 * trades are kept: they still count toward unlocking real money.
 * @returns why it could not be done, or null
 */
export async function restartPractice(deviceId, startUsd, { priceOf = priceNow } = {}) {
  const rows = await priced(await everyRow("orders", { device_id: deviceId, mode: "paper", status: "filled_paper" }), priceOf);
  const stuck = rows.find((r) => !(r.price > 0));
  if (stuck) return `We can't get a price for ${stuck.order.symbol} right now, so your open trades can't be ended. Please try again in a moment.`;
  for (const { order, price } of rows) await settleOrder(order, price, { why: "you started practice again", cost: costOf(order.venue), quiet: true });
  // A moment later than now, so the trades just ended above can't count in the new account.
  await editSettings(deviceId, (s) => ({ ...s, practice: { start_usd: startUsd, since: new Date(Date.now() + 1).toISOString() } }));
  return null;
}
