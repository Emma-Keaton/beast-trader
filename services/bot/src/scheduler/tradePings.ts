/**
 * Trade pings — real-time Telegram messages on order events.
 *
 * Called from the execution layer whenever an order is proposed, executed,
 * filled, stopped out, or blocked. Includes symbol, side, size, price,
 * confidence, and P&L estimate.
 */

import { Bot } from "grammy";
import { getUser, getSettings } from "../storage/queries.js";

export interface TradePingEvent {
  chatId: string;
  event: "proposed" | "executed" | "filled" | "stopped_out" | "blocked";
  symbol: string;
  side: "BUY" | "SELL";
  notionalUsd: number;
  price: number;
  confidence?: number;
  pnlUsd?: number;
  reason?: string;
  venue?: "cex" | "dex";
}

let botInstance: Bot | null = null;

export function setBot(bot: Bot) {
  botInstance = bot;
}

/** Send a trade ping to the user's chat. */
export async function sendTradePing(event: TradePingEvent) {
  if (!botInstance) return;

  const user = await getUser(event.chatId).catch(() => null);
  const settings = await getSettings(event.chatId).catch(() => null);

  const emoji = {
    proposed: "📋",
    executed: "✅",
    filled: "💰",
    stopped_out: "🛑",
    blocked: "🚫",
  }[event.event];

  const pnlText = event.pnlUsd !== undefined
    ? ` • P&L: $${event.pnlUsd.toFixed(2)}`
    : "";

  const confText = event.confidence !== undefined
    ? ` • Confidence: ${(event.confidence * 100).toFixed(0)}%`
    : "";

  const text =
    `${emoji} <b>Trade ${event.event}</b>\n` +
    `<b>${event.symbol}</b> • ${event.side}\n` +
    `Size: $${event.notionalUsd.toFixed(2)} @ $${event.price.toFixed(2)}${pnlText}${confText}\n` +
    `Venue: ${event.venue ?? "—"}\n` +
    (event.reason ? `Reason: ${event.reason}\n` : "");

  try {
    await botInstance.api.sendMessage(event.chatId, text, { parse_mode: "HTML" });
  } catch (err) {
    console.error("[trade-ping] failed:", (err as Error).message);
  }
}
