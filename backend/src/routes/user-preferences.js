import { Router } from "express";
import { ah } from "./index.js";
import { insertRow, getDb, listCollection, updateRow } from "../store.js";

export const userPreferencesRouter = Router();

// Get user preferences
userPreferencesRouter.get("/user-preferences", ah(async (req, res) => {
  const rows = await listCollection("user_preferences", req.chatId, "updated_at.desc");
  if (rows.length === 0) {
    return res.json({
      chat_id: req.chatId,
      min_confidence: 70,
      auto_trade: false,
      notify_on_signals: true,
      notify_on_whales: true,
      max_position_size_usd: 100,
      preferred_chains: ["solana", "ethereum"],
    });
  }
  res.json(rows[0]);
}));

// Update user preferences
userPreferencesRouter.put("/user-preferences", ah(async (req, res) => {
  const { min_confidence, auto_trade, notify_on_signals, notify_on_whales, max_position_size_usd, preferred_chains } = req.body || {};
  const existing = await listCollection("user_preferences", req.chatId, "updated_at.desc");
  const row = await insertRow("user_preferences", {
    chat_id: req.chatId,
    min_confidence: min_confidence !== undefined ? min_confidence : 70,
    auto_trade: auto_trade !== undefined ? auto_trade : false,
    notify_on_signals: notify_on_signals !== undefined ? notify_on_signals : true,
    notify_on_whales: notify_on_whales !== undefined ? notify_on_whales : true,
    max_position_size_usd: max_position_size_usd !== undefined ? max_position_size_usd : 100,
    preferred_chains: preferred_chains || ["solana", "ethereum"],
  });
  res.json(row);
}));