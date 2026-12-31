import { Router } from "express";
import { ah } from "./index.js";
import { listCollection } from "../store.js";

export const moneyMovementsRouter = Router();

// List money movements for this chat
moneyMovementsRouter.get("/money-movements", ah(async (req, res) => {
  const rows = await listCollection("money_movements", req.chatId, "detected_at.desc");
  res.json(rows.slice(0, 100));
}));

// Get a specific money movement
moneyMovementsRouter.get("/money-movements/:id", ah(async (req, res) => {
  const rows = await listCollection("money_movements", req.chatId, "detected_at.desc");
  const movement = rows.find(r => r.id === req.params.id);
  if (!movement) return res.status(404).json({ error: "not found" });
  res.json(movement);
}));