import { getDb, listCollection } from "../storage/queries.js";

export async function sendTradePings(bot: any) {
  const db = await getDb();
  if (!db) return;

  // Get unexecuted AI signals
  const signals = await db
    .from("ai_signals")
    .select("*")
    .eq("executed", false)
    .gt("confidence", 60)
    .order("created_at", { ascending: false })
    .limit(10);

  if (signals.error || !signals.data) return;

  for (const signal of signals.data) {
    const message = `🚨 <b>AI Signal</b>\n\n` +
      `Symbol: ${signal.symbol}\n` +
      `Side: ${signal.side}\n` +
      `Confidence: ${signal.confidence.toFixed(1)}%\n` +
      `Risk Score: ${signal.risk_score}/10\n` +
      `Source: ${signal.source_type}`;

    try {
      await bot.api.sendMessage(signal.chat_id, message, { parse_mode: "HTML" });
    } catch (err) {
      console.error(`Failed to send signal to ${signal.chat_id}:`, err instanceof Error ? err.message : err);
    }
  }
}