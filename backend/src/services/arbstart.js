/**
 * Starting and ending arbitrage with real money.
 *
 * It needs dollars on one exchange and a coin on the other. Nobody should have
 * to work out which coin and how much, so this picks the coin whose price gaps
 * came up most between the person's own exchanges, shows it, and buys it once
 * they agree, with no more than half the amount they set.
 */
import { config } from "../config.js";
import { chainBreaker } from "../ml/chains.js";
import { editSettings, findRows, getSettings, insertRow, updateRow } from "../store.js";
import { ARB_EXCHANGES, fillPrice, venueName } from "./arbitrage.js";
import { usualGaps } from "./arbsetup.js";
import { capabilities } from "./capabilities.js";
import { tradingPair } from "./exchange.js";
import { liveArbitrageEnabled, liveRisk } from "./executor.js";
import { funds } from "./funds.js";
import { checkPrerequisites, limitsFor } from "./gate.js";
import { standings } from "./lab.js";
import { EXCHANGE, FEE, outcome, resumeArbitrage } from "./livearb.js";
import { notice } from "./tradealerts.js";
import { esc } from "../core/telegramApi.js";

export const TOTAL = { min: 50, max: 5000, suggested: 100 };
const MONTH = 30 * 86_400_000;
const usd = (n) => `$${Number(n).toFixed(2)}`;
const freeOf = (b, asset) => b.balances.find((x) => x.asset === asset)?.free ?? 0;

export const provenNow = async () => (await standings()).find((s) => s.id === "arb_gap")?.level === "proven";

const gapsSeen = () => findRows("lab_trades", { strategy: "arb_gap" }, { limit: 1000, since: ["opened_at", new Date(Date.now() - MONTH).toISOString()], order: "opened_at.desc" });

/** What would be bought, where, for how much. Nothing is done. */
export async function planStart(deviceId, total, { fundsOf = funds } = {}) {
  if (!(typeof total === "number" && total >= TOTAL.min && total <= TOTAL.max)) return { problem: `Choose an amount from $${TOTAL.min} to $${TOTAL.max.toLocaleString("en-US")}.` };
  const settings = (await getSettings(deviceId)) ?? {};
  const [money, trades] = await Promise.all([fundsOf(deviceId, settings), gapsSeen()]);
  const mine = money.sources.filter((s) => ARB_EXCHANGES.includes(s.id) && s.ok);
  if (mine.length < 2) return { problem: "Connect two exchanges first." };
  const usdt = Object.fromEntries(mine.map((s) => [s.id, s.free_usd ?? 0]));
  // Never more than half, nor more than one trade may use under their own limits.
  const half = Math.floor(Math.min(total / 2, limitsFor(settings, "live", "cex").maxOrderUsd) * 100) / 100;
  const found = usualGaps(trades, Object.keys(usdt));
  if (!found.length) return { problem: "No price gaps came up between your two exchanges in the last month. Another pair of exchanges may suit this better." };
  const pairs = found.flatMap((g) => Object.keys(usdt).filter((id) => id !== g.sell && g.buy_names.includes(venueName(id))).map((away) => ({ symbol: g.symbol, home: g.sell, away, times: g.times })));
  const fits = pairs.find((p) => usdt[p.home] >= half && usdt[p.away] >= half);
  const best = fits ?? pairs[0];
  const plan = { ...best, home_name: venueName(best.home), away_name: venueName(best.away), total_usd: total, buy_usd: half };
  if (fits) return plan;
  const short = [best.home, best.away].filter((id) => usdt[id] < half).map((id) => `${venueName(id)} has ${usd(usdt[id])}`);
  return { ...plan, problem: `Each exchange needs ${usd(half)} in USDT for this. ${short.join(", and ")}.` };
}

/** Start, or note that this person wants to as soon as it is ready. `agreed` is the plan they were shown. */
export async function startArbitrage(deviceId, { total_usd, agreed }, ex = EXCHANGE) {
  const settings = (await getSettings(deviceId)) ?? {};
  if (settings.arb?.stock) {
    // Started before and stopped: the coins are still there.
    if (!liveArbitrageEnabled()) return { status: 409, error: "Arbitrage with real money is not open in this app yet." };
    await resumeArbitrage(deviceId);
    await editSettings(deviceId, ({ real_arbitrage_stopped: _seen, ...s }) => ({ ...s, real_arbitrage: true }));
    return { started: true };
  }
  const plan = await planStart(deviceId, total_usd, { fundsOf: ex.fundsOf });
  if (plan.problem) return { status: 409, error: plan.problem };
  if (!liveArbitrageEnabled() || !(await provenNow())) {
    await editSettings(deviceId, (s) => ({ ...s, arb_waiting: { total_usd, at: new Date().toISOString() } }));
    return { waiting: true };
  }
  if (!capabilities(settings).isAutonomous) return { status: 409, error: "Gaps last seconds, so Beast can't ask you about each one. Choose Real money and Trade by itself under Trading rules first." };
  if (agreed?.symbol !== plan.symbol || agreed?.home !== plan.home || agreed?.buy_usd !== plan.buy_usd) return { status: 409, error: "The best coin changed a moment ago. Look at the new plan and tap Start again.", plan };

  // One start at a time, whatever is tapped twice.
  let mine = false;
  await editSettings(deviceId, (s) => {
    mine = !s.arb && !(Date.now() - Date.parse(s.arb_starting ?? 0) < 5 * 60_000);
    return mine ? { ...s, arb_starting: new Date().toISOString() } : null;
  });
  if (!mine) return { status: 409, error: "This is already being started. Look again in a minute." };
  const release = () => editSettings(deviceId, ({ arb_starting: _done, ...s }) => s);
  try {
    const r = await buyFirst(deviceId, plan, ex);
    if (r.error) return { status: 409, error: r.error };
    await editSettings(deviceId, ({ arb_waiting: _w, real_arbitrage_stopped: _s, ...s }) => ({
      ...s, real_arbitrage: true,
      arb: { total_usd, symbol: plan.symbol, home: plan.home, away: plan.away, stock: { [plan.home]: r.qty, [plan.away]: 0 }, paid_usd: r.paid_usd, started_at: new Date().toISOString() },
    }));
    return { started: true, symbol: plan.symbol, paid_usd: r.paid_usd };
  } finally {
    await release();
  }
}

async function buyFirst(deviceId, plan, ex) {
  const { symbol, home, buy_usd } = plan;
  const book = await ex.orderBook(home, symbol);
  const price = fillPrice(book.asks, buy_usd);
  if (!price) return { error: `There is too little ${symbol} for sale on ${venueName(home)} right now. Try again later.` };
  const qty = await ex.commonAmount(symbol, (buy_usd * 0.99) / price, [home, plan.away]);
  if (!(qty * price >= 10)) return { error: "The amount is too small for these exchanges." };
  const gate = await checkPrerequisites({
    deviceId, symbol: tradingPair(symbol), side: "buy", notionalUsd: qty * price, intent: "live", exchangeId: home, modelBasis: "strategy", strategy: "arb_gap", pair: true, fundsOf: ex.fundsOf,
    venue: "cex", chain: "cex", breakerOverride: chainBreaker("cex"), ...(await liveRisk(deviceId)),
  });
  if (!gate.allowed) return { error: `Not started: ${gate.failures.map((f) => f.detail).join("; ")}.` };
  const row = await insertRow("orders", {
    device_id: deviceId, symbol, chain: "cex", venue: "arb", side: "BUY", qty, notional_usd: Number((qty * price).toFixed(2)), limit_price: price, filled_price: 1, mode: "live", status: "submitting",
    exchange_id: home, model_basis: "strategy", model: "arb_gap", strategy: "arb_gap", token_mint: `start:${symbol}`, testnet: config.network !== "mainnet", rationale: `Starting coins on ${venueName(home)}, for price gaps.`,
  });
  const order = { symbol, side: "BUY", amount: qty, price, clientOrderId: String(row.id).replace(/-/g, "").slice(0, 32) };
  const since = Date.now() - 2000;
  const r = await ex.placeOrder(deviceId, home, order, { allowLive: true, breakerCanTrade: true, maxSlippage: 0.005 }).catch((err) => ({ ok: false, status: "unknown", reason: err.message }));
  const done = await outcome(ex, deviceId, home, order, r, since);
  if (!done) {
    await updateRow("orders", row.id, { status: "submitted_live", note: "the exchange did not say whether this went through" });
    return { error: `${venueName(home)} did not say whether the order went through. Look at your ${symbol} there before you try again.` };
  }
  if (!done.amount) {
    await updateRow("orders", row.id, { status: "unfilled_live", note: r.reason ?? "the price moved before it filled" });
    return { error: `Nothing was bought: ${r.reason ?? "the price moved"}. Try again in a moment.` };
  }
  const paid = done.amount * done.price;
  const now = new Date().toISOString();
  // Only the fee is gone. The coins are still the person's, so they are no loss.
  await updateRow("orders", row.id, { status: "settled", qty: done.amount, notional_usd: Number(paid.toFixed(2)), exit_price: 1 - FEE, pnl_usd: Number((-paid * FEE).toFixed(6)), pnl_pct: -FEE, filled_at: now, settled_at: now, note: "starting coins bought" });
  await notice(deviceId, `✅ <b>Price gaps between exchanges has started</b>\nBought ${usd(paid)} of ${esc(symbol)} on ${esc(venueName(home))}. Beast now waits for gaps that cover every fee.`, "See it", "/account/arbitrage");
  // The fee is often taken from the coin itself.
  return { qty: done.amount * (1 - FEE), paid_usd: Number(paid.toFixed(2)) };
}

/** Stop taking gaps. The coins stay where they are until the person sells them. */
export const stopArbitrage = (deviceId) => editSettings(deviceId, ({ arb_waiting: _w, ...s }) => ({ ...s, real_arbitrage: false }));

/**
 * Sell the coins Beast bought for this, on both exchanges, and end it.
 * @returns null when there are none, `{ sold, symbol, pnl_usd }`, or `{ error, symbol }` when some are left
 */
export async function sellStock(deviceId, ex = EXCHANGE) {
  const { arb } = (await stopArbitrage(deviceId)) ?? {};
  if (!arb?.stock) return null;
  const { symbol } = arb;
  const problems = [];
  let got = arb.sold_usd ?? 0;
  const stock = { ...arb.stock };
  for (const [venue, held] of Object.entries(arb.stock)) {
    if (!(held > 0)) continue;
    const [balance, book] = await Promise.all([ex.fetchBalance(deviceId, venue), ex.orderBook(venue, symbol).catch(() => null)]);
    const price = book?.bids?.[0]?.[0];
    if (!balance.ok || !(price > 0)) { problems.push(`${venueName(venue)} could not be read`); continue; }
    const amount = Math.min(held, freeOf(balance, symbol));
    // Exchanges refuse crumbs, so what is worth less than about $5 stays.
    if (amount * price < 5) { stock[venue] = 0; continue; }
    const order = { symbol, side: "SELL", amount, price };
    const since = Date.now() - 2000;
    const r = await ex.placeOrder(deviceId, venue, order, { allowLive: true, breakerCanTrade: true, maxSlippage: 0.01 }).catch((err) => ({ ok: false, status: "unknown", reason: err.message }));
    const done = await outcome(ex, deviceId, venue, order, r, since);
    if (!done) { problems.push(`${venueName(venue)} did not say whether the sale went through, so look there`); stock[venue] = 0; continue; }
    if (!done.amount) { problems.push(`${venueName(venue)}: ${r.reason ?? "no sale at a fair price yet"}`); continue; }
    got += done.amount * done.price * (1 - FEE);
    const rest = held - done.amount;
    stock[venue] = rest * price < 5 ? 0 : rest;
    if (stock[venue]) problems.push(`part of it is still on ${venueName(venue)}`);
  }
  const left = Object.values(stock).some((q) => q > 0);
  await editSettings(deviceId, ({ arb: a, ...s }) => (left ? { ...s, arb: { ...a, stock, sold_usd: got } } : s));
  if (left || problems.length) return { error: problems.join("; "), symbol };
  const pnl = got - arb.paid_usd;
  const now = new Date().toISOString();
  await insertRow("orders", {
    device_id: deviceId, symbol, chain: "cex", venue: "arb", side: "BUY", qty: 1, notional_usd: arb.paid_usd, limit_price: 1, filled_price: 1, exit_price: got / arb.paid_usd, mode: "live", status: "settled", exchange_id: arb.home,
    model_basis: "strategy", model: "arb_gap", strategy: "arb_gap", token_mint: `end:${symbol}`, testnet: config.network !== "mainnet", pnl_usd: Number(pnl.toFixed(6)), pnl_pct: Number((pnl / arb.paid_usd).toFixed(6)), filled_at: now, settled_at: now,
    rationale: "Starting coins sold again.", note: "the change in the coin's own price while it was held",
  });
  return { sold: true, symbol, pnl_usd: Number(pnl.toFixed(2)) };
}

/** Everyone who tapped Start early hears once that it is ready. They still see the plan and agree before money moves. */
export async function tellWaiting(rows) {
  const waiting = rows.filter((r) => r.settings?.arb_waiting);
  if (!waiting.length || !liveArbitrageEnabled() || !(await provenNow())) return 0;
  for (const r of waiting) {
    await editSettings(r.device_id, ({ arb_waiting: _told, ...s }) => s);
    await notice(r.device_id, "✅ <b>Price gaps between exchanges is ready</b>\nThe practice results are good enough to use real money. Open it to see which coin Beast would buy, and for how much. Nothing is bought before you agree.", "See the plan", "/account/arbitrage");
  }
  return waiting.length;
}
