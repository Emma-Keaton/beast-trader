/**
 * Coins the app bought on a user's exchange: sell them at the stop, the target
 * or the time limit.
 *
 * As with on-chain positions, a bought row stays `filled_live` until a real
 * sale closes it. Only coins the app bought are ever sold; whatever else the
 * user keeps on the exchange is never touched.
 */
import { findRows, getSettings, updateRow, updateWhere } from "../store.js";
import { recordLive } from "../ml/chains.js";
import { fetchBalance, fetchFills, placeOrder, tradingPair } from "./exchange.js";
import { creditSource, liveTradingEnabled } from "./executor.js";
import { priceNow } from "./lab.js";
import { exitReason } from "./onchain/trade.js";
import { persistBreakers, syncSafety } from "./safety.js";
import { alertSettled, alertTrouble } from "./tradealerts.js";

const LIVE = { mode: "live", venue: "cex", side: "BUY" };
const FEES = 0.002;
/** How long an exchange gets to report what happened to an order. */
const UNSURE_MS = 5 * 60_000;

const live = (where) => findRows("orders", { ...LIVE, ...where }, { limit: 500 });
const save = async (o, patch) => (await updateRow("orders", o.id, patch), { ...o, ...patch });

/** What this device holds through the app on its exchange. */
export const heldOnExchange = async (deviceId, symbol) => (await live({ device_id: deviceId, status: "filled_live" })).filter((o) => !symbol || o.symbol === symbol);

/** Book a finished sale. Selling only part keeps the rest open. */
async function book(o, sold, price, why) {
  const qty = Number(o.qty);
  const net = price / Number(o.filled_price) - 1 - FEES;
  if (sold < qty * 0.98) {
    const kept = qty - sold;
    return save(o, {
      status: "filled_live", qty: kept, notional_usd: Number((kept * Number(o.filled_price)).toFixed(2)),
      pnl_usd: Number(((Number(o.pnl_usd) || 0) + sold * Number(o.filled_price) * net).toFixed(6)),
      note: "part of this was sold; the rest will be sold next",
    });
  }
  const done = await save(o, {
    status: "settled", exit_price: price, pnl_pct: Number(net.toFixed(6)),
    pnl_usd: Number(((Number(o.pnl_usd) || 0) + Number(o.notional_usd) * net).toFixed(6)),
    settled_at: new Date().toISOString(), note: `sold: ${why}`,
  });
  recordLive("cex", net, o.lab_trade_id);
  await persistBreakers().catch((err) => console.warn("[exchange] breaker state not saved:", err.message));
  if (o.source_id) await creditSource(o.source_id, net);
  await alertSettled(o.device_id, done);
  return done;
}

/** Sell one position. Whoever claims the row does the selling; everyone else gets null. */
export async function closeOnExchange(position, price, why, { sell = placeOrder, balance = fetchBalance } = {}) {
  const [o] = await updateWhere("orders", { id: position.id, status: "filled_live" }, { status: "closing", closing_at: new Date().toISOString() });
  if (!o) return null;
  const release = (note) => save(o, { status: "filled_live", note });
  try {
    // The buying fee is often taken from the coin itself, so slightly less is there.
    const b = await balance(o.device_id, o.exchange_id, { testnet: o.testnet });
    if (!b.ok) return release(`could not sell: ${b.reason}`);
    const base = tradingPair(o.symbol).split("/")[0];
    const free = b.balances.find((x) => x.asset === base)?.free ?? 0;
    if (!(free > 0)) return save(o, { status: "closed_outside", settled_at: new Date().toISOString(), note: "this coin is no longer on the exchange, so the result is unknown" });
    const r = await sell(o.device_id, o.exchange_id, { symbol: o.symbol, side: "SELL", amount: Math.min(free, Number(o.qty)), price }, { allowLive: true, breakerCanTrade: true, testnet: o.testnet });
    // The fee shortfall is not a part sale.
    if (r.status === "filled") return book(o, r.filled >= Math.min(free, Number(o.qty)) * 0.98 ? Number(o.qty) : r.filled, r.price ?? price, why);
    if (r.status === "unknown" || r.status === "submitted") return save(o, { exit_tx: r.exchangeOrderId ?? null, note: "the exchange has not confirmed the sale yet" });
    return release(r.status === "unfilled" ? "could not sell at a fair price yet" : `could not sell: ${r.reason}`);
  } catch (err) {
    return release(`could not sell: ${err.message}`);
  }
}

/** Ask the exchange what became of an order it never confirmed. */
async function reconcile(o, fills) {
  const selling = o.status === "closing";
  const since = Date.parse(selling ? o.closing_at : o.created_at);
  if (Date.now() - since < 60_000) return;
  const r = await fills(o.device_id, o.exchange_id, { symbol: o.symbol, side: selling ? "sell" : "buy", since: since - 5000, orderId: selling ? o.exit_tx : o.venue_order_id, testnet: o.testnet });
  if (r.ok && r.amount > 0) {
    if (selling) return book(o, r.amount >= Number(o.qty) * 0.97 ? Number(o.qty) : r.amount, r.price, "confirmed late");
    return save(o, { status: "filled_live", qty: r.amount, filled_price: r.price, notional_usd: Number((r.amount * r.price).toFixed(2)), filled_at: new Date().toISOString(), note: "filled, confirmed late" });
  }
  if (!r.ok || Date.now() - since < UNSURE_MS) return;
  return selling ? save(o, { status: "filled_live", note: "the last sale did not go through; it will be tried again" }) : save(o, { status: "live_failed", note: "the order was not filled" });
}

/** Every minute, for every user with coins the app bought on an exchange. */
export async function manageExchangePositions({ priceOf = priceNow, sell, balance, fills = fetchFills, budgetMs = 100_000 } = {}) {
  const out = { open: 0, sold: 0, failed: 0 };
  if (!liveTradingEnabled()) return { ...out, off: true };
  const deadline = Date.now() + budgetMs;
  const rows = (await Promise.all(["filled_live", "closing", "submitting", "submitted_live"].map((status) => live({ status })))).flat();
  if (!rows.length) return out;
  const safety = await syncSafety();
  for (const o of rows) {
    if (Date.now() > deadline) break;
    try {
      if (o.status !== "filled_live") {
        await reconcile(o, fills);
        continue;
      }
      out.open++;
      if (!safety.ok || safety.halted || (await getSettings(o.device_id))?.trading_mode !== "live") continue;
      const price = await priceOf(o);
      const why = exitReason(o, price);
      if (!why || !price) continue;
      const r = await closeOnExchange(o, price, why, { sell, balance });
      if (r?.status === "settled") out.sold++;
      else if (r && r.note !== o.note) await alertTrouble(o.device_id, r); // once per cause
    } catch (err) {
      out.failed++;
      console.warn(`[exchange] ${o.id}: ${err.message}`);
    }
  }
  return out;
}
