import { Router } from "express";
import { ah } from "./index.js";
import { insertRow, getDb, listCollection, updateRow, deleteRow } from "../store.js";

export const signalSourcesRouter = Router();

// List all signal sources for this chat
signalSourcesRouter.get("/signal-sources", ah(async (req, res) => {
  const rows = await listCollection("signal_sources", req.chatId, "created_at.desc");
  res.json(rows);
}));

// Add a signal source
signalSourcesRouter.post("/signal-sources", ah(async (req, res) => {
  const { source_type, source_id, source_name, source_url } = req.body || {};
  if (!source_type || !source_id || !source_name) {
    return res.status(400).json({ error: "source_type, source_id, source_name required" });
  }
  const row = await insertRow("signal_sources", {
    chat_id: req.chatId,
    source_type,
    source_id,
    source_name,
    source_url: source_url || null,
    is_active: true,
  });
  res.status(201).json(row);
}));

// Update a signal source (toggle active, etc.)
signalSourcesRouter.patch("/signal-sources/:id", ah(async (req, res) => {
  const { is_active, source_name, source_url } = req.body || {};
  const row = await updateRow("signal_sources", req.params.id, { is_active, source_name, source_url });
  if (!row) return res.status(404).json({ error: "not found" });
  res.json(row);
}));

// Delete a signal source
signalSourcesRouter.delete("/signal-sources/:id", ah(async (req, res) => {
  await deleteRow("signal_sources", req.chatId, { id: req.params.id });
  res.json({ ok: true });
}));

// Get raw signals from this source
signalSourcesRouter.get("/signal-sources/:id/raw-signals", ah(async (req, res) => {
  const rows = await listCollection("raw_signals", req.chatId, "received_at.desc");
  const filtered = rows.filter(r => r.source_id === req.params.id);
  res.json(filtered.slice(0, 50));
}));