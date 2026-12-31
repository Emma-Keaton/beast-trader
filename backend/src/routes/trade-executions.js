import { Router } from "express";
import { ah } from "./index.js";
import { listCollection } from "../store.js";

export const tradeExecutionsRouter = Router();

// List trade executions for this chat
tradeExecutionsRouter.get("/trade-executions", ah(async (req, res) => {
  const rows = await listCollection("trade_executions", req.chatId, "executed_at.desc");
  res.json(rows.slice(0, 100));
}));

// Get a specific trade execution
tradeExecutionsRouter.get("/trade-executions/:id", ah(async (req, res) => {
  const rows = await listCollection("trade_executions", req.chatId, "executed_at.desc");
  const execution = rows.find(r => r.id === req.params.id);
  if (!execution) return res.status(404).json({ error: "not found" });
  res.json(execution);
}));