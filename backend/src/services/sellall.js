/** "Sell everything": every coin Beast bought with real money goes back to dollars. */
import { editSettings, findRows } from "../store.js";
import { closeOnExchange } from "./exchangePositions.js";
import { priceNow } from "./lab.js";
import { sellStock } from "./arbstart.js";
import { closePosition } from "./onchain/trade.js";

const BUDGET_MS = 200_000;

/**
 * Buying stops first, or Beast would buy again while it sells.
 * @returns what was sold, and what is still held and why
 */
export async function sellEverything(deviceId, { priceOf = priceNow, close = closePosition, closeEx = closeOnExchange, stock = sellStock, budgetMs = BUDGET_MS } = {}) {
  await editSettings(deviceId, (s) => ({ ...s, autopilot: false }));
  const until = Date.now() + budgetMs;
  const held = (await findRows("orders", { device_id: deviceId, mode: "live", side: "BUY", status: "filled_live" }, { limit: 200 })).filter((o) => o.venue === "dex" || o.venue === "cex");
  const out = { sold: [], left: [] };
  // One after another in the same place, so two sales never fight over one wallet.
  const places = Map.groupBy(held, (o) => (o.venue === "dex" ? o.chain : o.exchange_id));
  const sell = async (o) => {
    if (Date.now() > until) return out.left.push({ symbol: o.symbol, why: "there was no time left, tap again" });
    try {
      const why = "you sold everything";
      const price = o.venue === "cex" ? await priceOf(o) : null;
      if (o.venue === "cex" && !(price > 0)) return out.left.push({ symbol: o.symbol, why: "its price can't be read right now" });
      const r = o.venue === "dex" ? await close(o, why) : await closeEx(o, price, why);
      if (r?.status === "settled" || r?.status === "closed_outside") out.sold.push({ symbol: o.symbol, pnl_usd: r.pnl_usd ?? null });
      else out.left.push({ symbol: o.symbol, why: r?.note ?? "it is already being sold" });
    } catch (err) {
      out.left.push({ symbol: o.symbol, why: err.message });
    }
  };
  await Promise.all([...places.values()].map(async (rows) => { for (const o of rows) await sell(o); }));
  const coins = await stock(deviceId).catch((err) => ({ error: err.message }));
  if (coins?.error) out.left.push({ symbol: coins.symbol ?? "Price gap coins", why: coins.error });
  else if (coins?.sold) out.sold.push({ symbol: coins.symbol, pnl_usd: coins.pnl_usd });
  return out;
}
