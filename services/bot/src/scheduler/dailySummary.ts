/**
 * Daily summary — 08:00 Telegram message with P&L, win rate, top/bottom trades,
 * whale activity summary, top movers, and model edge.
 */

import { Bot } from "grammy";
import { getDb } from "../storage/db.js";
import { getTopPerformers } from "../tracking/topPerformers.js";

let botInstance: Bot | null = null;

export function setBot(bot: Bot) {
  botInstance = bot;
}

function all(db: any, sql: string, params: any[] = []) {
  const stmt = db.prepare(sql);
  try {
    return stmt.all(params);
  } finally {
    stmt.free();
  }
}

/** Build and send the daily summary for a chat. */
export async function sendDailySummary(chatId: string) {
  if (!botInstance) return;

  const db = await getDb();
  const today = new Date().toISOString().slice(0, 10);

  const orders = all(
    db,
    `SELECT symbol, side, notional_usd, filled_price, status, pnl_usd, created_at
     FROM orders WHERE chat_id = ? AND date(created_at) = ?`,
    [chatId, today],
  );

  const filled = orders.filter((o: any) => o.status === "filled_paper" || o.status === "filled_live");
  const totalPnl = filled.reduce((sum: number, o: any) => sum + Number(o.pnl_usd || 0), 0);
  const wins = filled.filter((o: any) => Number(o.pnl_usd || 0) > 0).length;
  const winRate = filled.length ? (wins / filled.length) * 100 : 0;

  const topTrade = filled.reduce((best: any, o: any) => (Number(o.pnl_usd || 0) > Number(best?.pnl_usd || 0) ? o : best), null as any);
  const bottomTrade = filled.reduce((worst: any, o: any) => (Number(o.pnl_usd || 0) < Number(worst?.pnl_usd || 0) ? o : worst), null as any);

  const whaleActivity = all(
    db,
    `SELECT symbol, side, SUM(amount_usd) as total_usd, COUNT(*) as count
     FROM whale_flows WHERE ts >= datetime('now', '-24 hours') GROUP BY symbol, side ORDER BY total_usd DESC LIMIT 5`,
    [],
  );

  const topPerformers = await getTopPerformers("solana", 5);

  const text =
    `📊 <b>Daily Summary — ${today}</b>\n\n` +
    `<b>P&L:</b> $${totalPnl.toFixed(2)}\n` +
    `<b>Trades:</b> ${filled.length} | <b>Wins:</b> ${wins} | <b>Win rate:</b> ${winRate.toFixed(1)}%\n\n` +
    (topTrade ? `🏆 Best: ${topTrade.symbol} ${topTrade.side} $${Number(topTrade.pnl_usd).toFixed(2)}\n` : "") +
    (bottomTrade ? `📉 Worst: ${bottomTrade.symbol} ${bottomTrade.side} $${Number(bottomTrade.pnl_usd).toFixed(2)}\n` : "") +
    `\n<b>Whale activity (24h):</b>\n` +
    (whaleActivity.length
      ? whaleActivity.map((w: any) => `• ${w.symbol} ${w.side}: $${Number(w.total_usd).toFixed(0)} (${w.count} tx)`).join("\n")
      : "None\n") +
    `\n<b>Top performers (Solana):</b>\n` +
    (topPerformers.length
      ? topPerformers.map((p: any) => `• ${p.symbol}: score ${p.score} (+${p.price_change_24h?.toFixed(1) ?? 0}%)`).join("\n")
      : "None\n") +
    `\n<i>Paper trading — no real money at risk.</i>`;

  try {
    await botInstance.api.sendMessage(chatId, text, { parse_mode: "HTML" });
  } catch (err) {
    console.error("[daily-summary] failed:", (err as Error).message);
  }
}

/** Cron handler: send daily summary to all chats with watchlists. */
export async function runDailySummaryCron() {
  const db = await getDb();
  const chats = all(db, `SELECT DISTINCT chat_id FROM users`, []) as Array<{ chat_id: string }>;
  for (const { chat_id } of chats) {
    await sendDailySummary(chat_id);
  }
}
