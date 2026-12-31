import { Router } from "express";
import { ah } from "./index.js";
import { rateLimit } from "../core/ratelimit.js";
import { deleteRow, getSettings, findRows, insertNew, updateWhere } from "../store.js";
import { recentMovements, sourceHealth } from "../services/marketflow.js";
import { newSource } from "../services/telegram.js";
import { executeSignal, ingest, prefsOf, savePrefs } from "../services/signals/pipeline.js";
import { resolveSource } from "../services/signals/sources.js";
import { llmEnabled } from "../services/signals/interpret.js";

export const signalsRouter = Router();

const UUID = /^[0-9a-f-]{36}$/i;
signalsRouter.param("id", (req, res, next, id) => (UUID.test(id) ? next() : res.status(404).json({ error: "not found" })));
const perDevice = (max) => rateLimit({ max, key: (req) => req.deviceId });
const MAX_SOURCES = 25;

signalsRouter.get("/signal-sources", ah(async (req, res) => {
  res.json(await findRows("signal_sources", { device_id: req.deviceId }));
}));

signalsRouter.post("/signal-sources", perDevice(10), ah(async (req, res) => {
  const { type, value } = req.body ?? {};
  let resolved;
  try {
    resolved = await resolveSource(type, value);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
  if ((await findRows("signal_sources", { device_id: req.deviceId })).length >= MAX_SOURCES) {
    return res.status(409).json({ error: `You can follow up to ${MAX_SOURCES} sources.` });
  }
  const [row] = await insertNew("signal_sources", [newSource(req.deviceId, type, resolved.ref, resolved.name)], ["device_id", "source_type", "source_ref"]);
  if (!row) return res.status(409).json({ error: "You already follow that source." });
  res.status(201).json(row);
}));

signalsRouter.patch("/signal-sources/:id", ah(async (req, res) => {
  if (typeof req.body?.is_active !== "boolean") return res.status(400).json({ error: "is_active must be true or false" });
  const [row] = await updateWhere("signal_sources", { id: req.params.id, device_id: req.deviceId }, { is_active: req.body.is_active });
  if (!row) return res.status(404).json({ error: "not found" });
  res.json(row);
}));

signalsRouter.delete("/signal-sources/:id", ah(async (req, res) => {
  res.json({ ok: await deleteRow("signal_sources", req.deviceId, { id: req.params.id }) });
}));

signalsRouter.get("/ai-signals", ah(async (req, res) => {
  res.json(await findRows("ai_signals", { device_id: req.deviceId }));
}));

/** Interpret pasted text. Never trades by itself; the user decides from the result. */
signalsRouter.post("/ai-signals", perDevice(20), ah(async (req, res) => {
  const text = req.body?.text;
  if (typeof text !== "string" || !text.trim() || text.length > 4000) return res.status(400).json({ error: "text is required, up to 4000 characters" });
  const r = await ingest({ deviceId: req.deviceId, text, sourceType: "paste", autoExecute: false });
  if (r.duplicate) return res.status(409).json({ error: "You just submitted that signal." });
  res.status(201).json(r.signal);
}));

signalsRouter.post("/ai-signals/:id/execute", perDevice(20), ah(async (req, res) => {
  const [signal] = await findRows("ai_signals", { id: req.params.id, device_id: req.deviceId }, { limit: 1 });
  if (!signal) return res.status(404).json({ error: "not found" });
  const r = await executeSignal(req.deviceId, signal, { confirmed: true });
  res.status(r.order || r.proposal ? 200 : 409).json(r.order || r.proposal ? r : { ...r, error: r.reason });
}));

signalsRouter.get("/market-sources", ah(async (_req, res) => res.json(await sourceHealth())));

signalsRouter.get("/money-movements", ah(async (req, res) => {
  const kind = ["cex_trade", "cex_spike", "dex_spike", "whale_transfer", "open_bets"].includes(req.query.kind) ? req.query.kind : undefined;
  const symbol = /^[A-Za-z0-9]{1,15}$/.test(req.query.symbol ?? "") ? String(req.query.symbol).toUpperCase() : undefined;
  res.json(await recentMovements({ kind, symbol }));
}));

/** Orders that came from a signal. The orders table is the one trade ledger. */
signalsRouter.get("/trade-executions", ah(async (req, res) => {
  res.json((await findRows("orders", { device_id: req.deviceId }, { limit: 500 })).filter((o) => o.signal_id));
}));

signalsRouter.get("/user-preferences", ah(async (req, res) => {
  res.json({ ...prefsOf(await getSettings(req.deviceId)), language_model: llmEnabled() });
}));

signalsRouter.put("/user-preferences", ah(async (req, res) => {
  const r = await savePrefs(req.deviceId, req.body);
  if (r.error) return res.status(400).json({ error: r.error });
  res.json({ ...r.prefs, language_model: llmEnabled() });
}));
