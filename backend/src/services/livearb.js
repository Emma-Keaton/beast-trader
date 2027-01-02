/**
 * Arbitrage between exchanges with real money.
 *
 * Off unless the owner sets both LIVE_TRADING_ENABLED and LIVE_ARBITRAGE_ENABLED,
 * and then off for each person until they switch it on themselves. It also passes
 * the same gate as every other order, so the strategy must have a proven record.
 *
 * The money has to be in place beforehand: dollars (USDT) on the exchange that
 * sells cheaply, and the coin on the one that pays more. Moving a coin takes
 * minutes, and the gap is gone by then. So this sells coins the person already
 * owns and buys the same amount back elsewhere at the same moment.
 *
 * The danger is one side filling without the other. Then the difference is
 * traded back at once. If that can't be done, or an exchange doesn't say what
 * happened, real-money arbitrage stops for that person until they look.
 */
import { config } from "../config.js";
import { chainBreaker, recordLive } from "../ml/chains.js";
import { riskProfile } from "../ml/riskprofile.js";
import { editSettings, findRows, getSettings, insertRow, updateRow } from "../store.js";
import { GAP, fillPrice, orderBook, venueName } from "./arbitrage.js";
import { capabilities } from "./capabilities.js";
import { commonAmount, fetchBalance, fetchFills, placeOrder, readCredentials, tradingPair } from "./exchange.js";
import { heldOnExchange } from "./exchangePositions.js";
import { liveArbitrageEnabled, liveRisk } from "./executor.js";
import { checkPrerequisites } from "./gate.js";
import { followed } from "./lab.js";
import { persistBreakers } from "./safety.js";
import { alertSettled, alertTrouble } from "./tradealerts.js";

/** What one exchange charges per trade. */
const FEE = 0.001;
/** How far the price may move while putting right a trade that filled on one side only. */
const REPAIR = 0.01;
/** Exchanges refuse orders smaller than about this, so a smaller difference is left as it is. */
const SMALL_USD = 5;
/** A share of each balance stays, for fees taken from it. */
const USABLE = 0.99;
const EXCHANGE = { fetchBalance, placeOrder, fetchFills, commonAmount, orderBook, pause: (ms) => new Promise((r) => setTimeout(r, ms)) };

const unfinished = async (deviceId) =>
  (await Promise.all(["submitting", "submitted_live"].map((status) => findRows("orders", { device_id: deviceId, mode: "live", venue: "arb", status }, { limit: 20 })))).flat();

async function stop(deviceId, order, reason) {
  await editSettings(deviceId, (s) => ({ ...s, real_arbitrage: false, real_arbitrage_stopped: { at: new Date().toISOString(), reason } }));
  const row = { ...order, status: "submitted_live", note: reason };
  await updateRow("orders", order.id, { status: row.status, note: reason });
  await alertTrouble(deviceId, row);
  return { action: "stopped", reason };
}

/** The person looked at their exchanges and switched it on again. */
export async function resumeArbitrage(deviceId) {
  for (const o of await unfinished(deviceId)) await updateRow("orders", o.id, { status: "closed_outside", settled_at: new Date().toISOString(), note: "you checked this one yourself, so the result is unknown" });
}

/** What an order really did. Null when the exchange can't say, which is not the same as nothing. */
async function outcome(ex, deviceId, venue, order, r, since) {
  if (r.status === "filled") return { amount: Number(r.filled), price: Number(r.price) };
  if (["unfilled", "refused", "failed"].includes(r.status)) return { amount: 0, price: 0 };
  let last = null;
  for (const wait of [1500, 4000]) {
    await ex.pause(wait);
    last = await ex.fetchFills(deviceId, venue, { symbol: order.symbol, side: order.side.toLowerCase(), since, orderId: r.exchangeOrderId ?? null });
    if (last.ok && last.amount > 0) return { amount: last.amount, price: last.price };
  }
  // Orders here fill at once or not at all, so two clear "nothing" answers are believed only for an order the exchange acknowledged.
  return last?.ok && r.status === "submitted" ? { amount: 0, price: 0 } : null;
}

/**
 * Trade one gap for one person.
 * @param trade an opened `arb_gap` practice trade; `evidence.route` names the exchanges
 * @returns `{ action: "traded" | "skipped" | "refused" | "stopped", reason? }`, or null when it is not for them
 */
export async function tradeGap(deviceId, trade, ex = EXCHANGE) {
  const route = trade.evidence?.route;
  if (!liveArbitrageEnabled() || trade.strategy !== "arb_gap" || !route) return null;
  const settings = (await getSettings(deviceId)) ?? {};
  if (settings.real_arbitrage !== true || settings.autopilot === false || !capabilities(settings).isAutonomous) return null;
  if (!(await followed(settings)).some((s) => s.id === "arb_gap")) return null;
  const { buy, sell } = route;
  const skipped = (reason) => ({ action: "skipped", reason });
  const [open] = await unfinished(deviceId);
  if (open) return stop(deviceId, open, "an earlier arbitrage trade was cut off, so check both exchanges");
  for (const id of [buy, sell]) if (!(await readCredentials(deviceId, id).catch(() => null))) return skipped(`${venueName(id)} is not connected`);

  const symbol = trade.symbol;
  const [dollars, coins, held, a, b] = await Promise.all([
    ex.fetchBalance(deviceId, buy), ex.fetchBalance(deviceId, sell), heldOnExchange(deviceId, symbol), ex.orderBook(buy, symbol), ex.orderBook(sell, symbol),
  ]);
  if (!dollars.ok || !coins.ok) return skipped("a balance could not be read");
  const free = (x, asset) => x.balances.find((y) => y.asset === asset)?.free ?? 0;
  // Coins bought by other strategies wait for their own stop and target.
  const spoken = held.filter((o) => o.exchange_id === sell).reduce((t, o) => t + Number(o.qty), 0);
  const stock = Math.max(0, free(coins, symbol) - spoken);
  // At the lower of the two prices, or the amount could come out larger than what is there.
  const worth = stock * (a.asks[0]?.[0] ?? 0);
  const risk = riskProfile(Number.isFinite(settings.risk_level) ? settings.risk_level : 50);
  const size = Math.min(GAP.size, risk.maxOrderUsd, config.maxOrderUsd, settings.max_order_usd ?? Infinity, free(dollars, "USDT") * USABLE, worth * USABLE);
  if (!(size >= 2 * SMALL_USD)) return skipped(worth < 2 * SMALL_USD ? `you hold too little ${symbol} on ${venueName(sell)}` : `you have too little USDT on ${venueName(buy)}`);

  // The books as they are now, not as they were when the gap was found.
  const [paid, got] = [fillPrice(a.asks, size), fillPrice(b.bids, size)];
  const net = paid && got ? got / paid - 1 - GAP.cost : -1;
  if (net < GAP.minNet || net > GAP.max) return skipped("the gap closed");
  const qty = await ex.commonAmount(symbol, size / paid, [buy, sell]);
  const notional = qty * paid;
  if (!(notional >= 2 * SMALL_USD)) return skipped("the amount is too small for these exchanges");

  const gate = await checkPrerequisites({
    deviceId, symbol: tradingPair(symbol), side: "buy", notionalUsd: notional, intent: "live", exchangeId: buy, modelBasis: "strategy", strategy: "arb_gap",
    venue: "cex", chain: "cex", breakerOverride: chainBreaker("cex"), ...(await liveRisk(deviceId)),
  });
  if (!gate.allowed) return { action: "refused", reason: gate.failures.map((f) => f.detail).join("; ") };

  // Written down first. If this stops halfway, the next run finds it and nothing more is traded.
  const order = await insertRow("orders", {
    device_id: deviceId, symbol, chain: "cex", venue: "arb", side: "BUY", qty, notional_usd: Number(notional.toFixed(2)), limit_price: paid, filled_price: 1, mode: "live", status: "submitting",
    exchange_id: buy, model_basis: "strategy", model: "arb_gap", strategy: "arb_gap", lab_trade_id: trade.id, token_mint: trade.token_mint, testnet: config.network !== "mainnet",
    rationale: `Bought on ${venueName(buy)} and sold on ${venueName(sell)} at the same moment.`,
  });
  const since = Date.now() - 2000;
  const id = String(order.id).replace(/-/g, "").slice(0, 28);
  const send = (venue, side, amount, price, tag, maxSlippage) =>
    ex.placeOrder(deviceId, venue, { symbol, side, amount, price, clientOrderId: `${id}${tag}` }, { allowLive: true, breakerCanTrade: true, maxSlippage })
      .catch((err) => ({ ok: false, status: "unknown", reason: err.message }));
  // Even if both fill at these limits, the fees are covered.
  const slack = net / 2;
  const fills = [];
  const trade1 = async (venue, side, amount, price, tag, maxSlippage) => {
    const r = await send(venue, side, amount, price, tag, maxSlippage);
    const o = await outcome(ex, deviceId, venue, { symbol, side }, r, since);
    if (o?.amount) fills.push({ side, ...o });
    return o;
  };
  const [bought, sold] = await Promise.all([trade1(buy, "BUY", qty, paid, "b", slack), trade1(sell, "SELL", qty, got, "s", slack)]);
  if (!bought || !sold) return stop(deviceId, order, `${venueName(bought ? sell : buy)} did not say whether the order went through, so check both exchanges`);
  if (!bought.amount && !sold.amount) {
    await updateRow("orders", order.id, { status: "unfilled_live", note: "the prices moved before either side filled" });
    return skipped("neither side filled");
  }

  const extra = bought.amount - sold.amount;
  if (Math.abs(extra) * paid >= SMALL_USD) {
    const fix = extra > 0
      ? await trade1(buy, "SELL", extra * (1 - 2 * FEE), bought.price, "x", REPAIR)
      : await trade1(sell, "BUY", -extra, sold.price, "x", REPAIR);
    const left = Math.abs(extra) - (fix?.amount ?? 0);
    if (!fix || left * paid >= SMALL_USD) return stop(deviceId, order, `only one side filled and it could not be put right: about ${Number(left.toPrecision(4))} ${symbol} too ${extra > 0 ? `much on ${venueName(buy)}` : `little on ${venueName(sell)}`}`);
  }

  const sum = (side, f) => fills.filter((x) => x.side === side).reduce((t, x) => t + f(x), 0);
  const cash = sum("SELL", (x) => x.amount * x.price) - sum("BUY", (x) => x.amount * x.price);
  const left = sum("BUY", (x) => x.amount) - sum("SELL", (x) => x.amount);
  const fees = fills.reduce((t, x) => t + x.amount * x.price * FEE, 0);
  const pnl = cash + left * paid - fees;
  const now = new Date().toISOString();
  const done = {
    status: "settled", qty: Math.max(bought.amount, sold.amount), exit_price: 1 + pnl / notional, pnl_usd: Number(pnl.toFixed(6)), pnl_pct: Number((pnl / notional).toFixed(6)), filled_at: now, settled_at: now,
    note: Math.abs(extra) * paid >= SMALL_USD ? "one side filled less, so the difference was traded back" : "both sides filled",
  };
  await updateRow("orders", order.id, done);
  recordLive("cex", done.pnl_pct, trade.id);
  await persistBreakers().catch((err) => console.warn("[livearb] breaker state not saved:", err.message));
  await alertSettled(deviceId, { ...order, ...done });
  return { action: "traded", order: { ...order, ...done } };
}

/** Every gap just found, one after another, so each sees the balances the last one left. */
export async function tradeGaps(deviceId, trades) {
  let traded = 0;
  for (const t of trades) {
    const r = await tradeGap(deviceId, t);
    if (r?.action === "traded") traded++;
    if (r && r.action !== "traded") console.log(`[livearb] ${t.symbol}: ${r.action}, ${r.reason}`);
    if (r?.action === "stopped") break;
  }
  return traded;
}
