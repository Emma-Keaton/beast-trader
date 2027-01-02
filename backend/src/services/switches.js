/**
 * Whether this app may use real money at all. The admin opens and closes it
 * from the admin area, for everybody at once. Each person then decides for
 * their own account; opening it here never moves anybody off practice money.
 *
 * The choice is kept in the database, because every server instance must obey
 * the same one. It is read again before every real order (`syncSafety`).
 *
 * The server settings LIVE_TRADING_ENABLED and LIVE_ARBITRAGE_ENABLED still
 * count: "false" keeps the switch closed whatever the admin area says, and
 * "true" is where it starts until somebody uses it.
 */
import { loadState, saveState } from "../store.js";

const KEY = "real_money";
const ENV = { trading: "LIVE_TRADING_ENABLED", arbitrage: "LIVE_ARBITRAGE_ENABLED" };
export const SWITCHES = Object.keys(ENV);
let saved = {};
let readAt = 0;
let unread = false;

const env = (name) => String(process.env[ENV[name]] ?? "").trim().toLowerCase();
export const locked = (name) => env(name) === "false";

/** Read the choice again if what this instance knows is older than `maxAgeMs`. */
export async function syncSwitches(maxAgeMs = 0) {
  if (maxAgeMs && Date.now() - readAt < maxAgeMs) return;
  try {
    saved = (await loadState(KEY)) ?? {};
    readAt = Date.now();
    unread = false;
  } catch (err) {
    unread = true; // not knowing counts as closed
    console.warn("[switches] not read:", err.message);
  }
}

const open = (name) => !unread && !locked(name) && (typeof saved[name] === "boolean" ? saved[name] : env(name) === "true");

/** May new trades use real money? */
export const liveTradingEnabled = () => open("trading");
/** Arbitrage has a switch of its own, and needs the one above as well. */
export const liveArbitrageEnabled = () => open("trading") && open("arbitrage");
/**
 * May coins bought with real money still be sold? Closing the switch stops new
 * purchases only, or it would switch off everybody's stop losses as well.
 */
export const liveExitsEnabled = () => !locked("trading") && (env("trading") === "true" || typeof saved.trading === "boolean");

export const switchState = () => ({
  trading: { on: liveTradingEnabled(), locked: locked("trading") },
  arbitrage: { on: liveArbitrageEnabled(), locked: locked("arbitrage") },
  at: saved.at ?? null,
});

/** @returns why it could not be changed, or null */
export async function setSwitch(name, on, by) {
  await syncSwitches();
  if (unread) return "The database is not answering, so nothing was changed.";
  if (on && locked(name)) return `${ENV[name]} is set to false on the server, which keeps this closed.`;
  if (on && name === "arbitrage" && !liveTradingEnabled()) return "Open real-money trading first. Arbitrage needs it.";
  // Closing trading closes arbitrage too, so it can't come back by surprise when trading reopens.
  const next = { ...saved, [name]: on, ...(name === "trading" && !on ? { arbitrage: false } : {}), by, at: new Date().toISOString() };
  await saveState(KEY, next);
  await syncSwitches();
  return null;
}
