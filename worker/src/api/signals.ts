import { getDb } from "../store.js";

export default async function handler(req: any, res: any) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const apiKey = req.headers["x-vercel-health-key"];
  if (apiKey !== process.env.VERCEL_WORKER_KEY) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  try {
    const { signal_id, chat_id } = req.body || {};
    if (!signal_id || !chat_id) {
      return res.status(400).json({ error: "signal_id and chat_id required" });
    }

    const db = await getDb();
    if (!db) return res.status(500).json({ error: "Database not configured" });

    const { data: signal, error } = await db
      .from("ai_signals")
      .select("*")
      .eq("id", signal_id)
      .eq("chat_id", chat_id)
      .single();

    if (!signal || signal.executed) {
      return res.status(404).json({ error: "Signal not found or already executed" });
    }

    // Execute trade via gate logic
    const { planOrder, executeOrder } = require("../execution/gate.js");
    const plan = await planOrder({ price_usd: signal.entry_price || 0 }, {
      symbol: signal.symbol,
      side: signal.side,
      confidence: signal.confidence,
      target_price: signal.take_profit,
      stop_price: signal.stop_loss,
      reason: `AI signal ${signal_id}`,
      model: signal.source_type,
    });

    if (!plan) return res.status(400).json({ error: "Trade gate blocked" });

    const order = await executeOrder(chat_id, plan);

    await db.from("ai_signals").update({ executed: true }).eq("id", signal_id);

    res.json({ ok: true, signal, order });
  } catch (err: any) {
    console.error("Signal execute error:", err.message);
    res.status(500).json({ error: err.message });
  }
}