import { getDb, listCollection, insertRow } from "../storage/queries.js";

export async function generateDailySummary(chatId: string) {
  const db = await getDb();
  if (!db) return null;

  // Get today's trades
  const trades = await listCollection("trade_executions", chatId, "executed_at.desc");
  const today = new Date().toISOString().split("T")[0];
  const todayTrades = trades.filter((t: any) => t.executed_at?.startsWith(today));

  const totalPnL = trades.reduce((sum: number, t: any) => sum + (t.pnl_usd || 0), 0);
  const winRate = trades.length > 0 ? (trades.filter((t: any) => (t.pnl_pct || 0) > 0).length / trades.length) * 100 : 0;

  const topTradeEntry = trades.length > 0 ? trades.reduce((a: any, b: any) => (a.pnl_pct || 0) > (b.pnl_pct || 0) ? a : b) : null;
  const bottomTradeEntry = trades.length > 0 ? trades.reduce((a: any, b: any) => (a.pnl_pct || 0) < (b.pnl_pct || 0) ? a : b) : null;

  const summary = {
    chat_id: chatId,
    summary_date: today,
    pnl_usd: totalPnL,
    trades: trades.length,
    wins: trades.filter((t: any) => (t.pnl_pct || 0) > 0).length,
    win_rate: Math.round(winRate * 100) / 100,
    top_trade: topTradeEntry ? topTradeEntry.symbol : null,
    bottom_trade: bottomTradeEntry ? bottomTradeEntry.symbol : null,
    whale_activity: 0, // TODO: count recent whale movements
    model_edge: 0, // TODO: calculate from backtest results
    payload: {},
  };

  const { data } = await db.from("daily_summaries").upsert({
    ...summary,
  }, { onConflict: "chat_id, summary_date" });

  return { ...summary, id: data?.[0]?.id };
}

export async function getDailySummary(chatId: string, date?: string) {
  const db = await getDb();
  if (!db) return null;
  const targetDate = date || new Date().toISOString().split("T")[0];
  const { data } = await db
    .from("daily_summaries")
    .select("*")
    .eq("chat_id", chatId)
    .eq("summary_date", targetDate)
    .single();
  return data;
}