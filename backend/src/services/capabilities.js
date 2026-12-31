/**
 * The two independent trading settings.
 *
 *   trading_mode    Does money move?   paper | live
 *   trade_authority Who decides?       auto | approve
 *
 * Which key signs is not a setting: it follows from the coin. Exchange coins use
 * the exchange key, on-chain coins use the trading wallet, and the trade gate
 * checks that the one an order needs is connected.
 *
 * Unknown values fail closed. A settings row written by an older version, or
 * edited by hand, must not be able to unlock trading by accident.
 */

export const TRADING_MODES = ["paper", "live"];
export const AUTHORITIES = ["auto", "approve"];

/** Resolve a settings object to validated, fail-closed capabilities. */
export function capabilities(settings = {}) {
  const trading_mode = TRADING_MODES.includes(settings.trading_mode) ? settings.trading_mode : "paper";
  // `auto` is the more dangerous value, so an unrecognised authority must not
  // default to it. Unknown becomes "approve": the user decides.
  const trade_authority = AUTHORITIES.includes(settings.trade_authority) ? settings.trade_authority : "approve";
  return {
    trading_mode,
    trade_authority,
    /**
     * Beast asks before each trade. Practice keeps its own answer, so letting
     * practice run alone never lets real money run alone.
     */
    asksFirst: trading_mode === "live" ? trade_authority === "approve" : settings.practice_authority === "approve",
    /** Simulation. Nothing can reach a venue whatever the other setting says. */
    isPaper: trading_mode === "paper",
    /** The app may place an order without asking anyone. */
    isAutonomous: trading_mode === "live" && trade_authority === "auto",
    /** The app proposes; a human decides. */
    isAssisted: trading_mode === "live" && trade_authority === "approve",
  };
}

/** What the app will actually do, in one sentence. The user reads this before giving away control. */
export function describeCapabilities({ trading_mode, trade_authority, asksFirst }) {
  if (trading_mode === "paper") {
    return asksFirst
      ? "Practice money. You confirm each trade before it is placed. No real orders are sent."
      : "Practice money. Beast places practice trades on its own. No real orders are sent.";
  }
  return trade_authority === "approve"
    ? "The app decides what to trade and when. You confirm each order before it is sent."
    : "The app places real orders on its own, through the exchange or trading wallet you connected.";
}
