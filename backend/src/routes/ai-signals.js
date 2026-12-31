import { Router } from "express";
import { ah } from "./index.js";
import { insertRow, getDb, listCollection, updateRow } from "../store.js";

export const aiSignalsRouter = Router();

// List AI signals for this chat
aiSignalsRouter.get("/ai-signals", ah(async (req, res) => {
  const rows = await listCollection("ai_signals", req.chatId, "created_at.desc");
  res.json(rows.slice(0, 100));
}));

// Create a new AI signal (from worker inference)
aiSignalsRouter.post("/ai-signals", ah(async (req, res) => {
  const { symbol, side, confidence, source_type, source_id, entry_price, stop_loss, take_profit, risk_score, expected_hold_time } = req.body || {};
  if (!symbol || !side || !confidence) {
    return res.status(400).json({ error: "symbol, side, confidence required" });
  }
  const row = await insertRow("ai_signals", {
    chat_id: req.chatId,
    symbol,
    side,
    confidence,
    source_type,
    source_id,
    entry_price: entry_price || null,
    stop_loss: stop_loss || null,
    take_profit: take_profit || null,
    risk_score: risk_score || 5,
    expected_hold_time: expected_hold_time || "day",
    executed: false,
  });
  res.status(201).json(row);
}));

// Execute an AI signal (place the trade)
aiSignalsRouter.post("/ai-signals/:id/execute", ah(async (req, res) => {
  const { executeTrade } = await import("../services/executor.js");
  const rows = await listCollection("ai_signals", req.chatId, "created_at.desc");
  const signal = rows.find(r => r.id === req.params.id);
  if (!signal) return res.status(404).json({ error: "signal not found" });
  if (signal.executed) return res.status(409).json({ error: "already executed" });

  // Execute via executor service
  const snapshot = { price_usd: signal.entry_price || 0 };
  const settings = (await (await import("../store.js")).getSettings(req.chatId)) || {};
  const plan = await (await import("../services/executor.js")).planOrder(snapshot, {
    symbol: signal.symbol,
    side: signal.side,
    confidence: signal.confidence,
    target_price: signal.take_profit,
    stop_price: signal.stop_loss,
    reason: `AI signal ${signal.id}`,
    model: signal.source_type,
  }, settings);

  if (!plan) return res.status(400).json({ error: "trade gate blocked this order" });

  const order = await (await import("../services/executor.js")).executeOrder(req.deviceId, plan);
  
  await updateRow("ai_signals", signal.id, { executed: true, execution_tx_hash: order.venue_order_id || null });
  
  // Record trade execution
  await insertRow("trade_executions", {
    signal_id: signal.id,
    chat_id: req.chatId,
    symbol: signal.symbol,
    side: signal.side,
    amount_usd: plan.notional_usd || signal.amount_usd || settings.max_position_size_usd || 100,
    entry_price: order.filled_price || signal.entry_price,
    venue: plan.venue || "paper",
    venue_order_id: order.venue_order_id || null,
    status: "filled",
  });

  res.json({ ok: true, signal, order });
}));

// Get AI signal status
aiSignalsRouter.get("/ai-signals/:id", ah(async (req, res) => {
  const rows = await listCollection("ai_signals", req.chatId, "created_at.desc");
  const signal = rows.find(r => r.id === req.params.id);
  if (!signal) return res.status(404).json({ error: "not found" });
  res.json(signal);
}));