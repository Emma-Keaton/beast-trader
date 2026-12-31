import express from "express";
import cors from "cors";
import { createBot } from "./index.js";
import { getDb, saveDb } from "./storage/db.js";
import { webhookCallback } from "grammy";
import {
  ensureUser, getUser, setTradingMode, upsertWallet, listWallets,
  getSettings, setSettings, addToWatchlist, listWatchlist, removeFromWatchlist,
} from "./storage/queries.js";
import { breaker } from "./risk/circuitBreaker.js";

export function createApp(botToken: string) {
  const app = express();
  app.disable("x-powered-by");
  app.use(cors({ origin: true }));
  app.use(express.json({ limit: "256kb" }));

  const bot = createBot(botToken);

  const wc: any = webhookCallback;
  app.use(`/webhook/${botToken}`, wc(bot));

  // ── REST API: health ──────────────────────────────────────────────────
  app.get("/api/health", async (_req, res) => {
    try {
      await getDb();
      res.json({ ok: true, storage: "sqlite", bot: "online" });
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // ── REST API: identity ────────────────────────────────────────────────
  app.get("/api/me", async (req, res) => {
    const chatId = String(req.query.chat_id ?? req.headers["x-chat-id"]);
    if (!chatId) return res.status(400).json({ error: "chat_id required" });
    await ensureUser(chatId);
    const user = await getUser(chatId);
    const wallets = await listWallets(chatId);
    const settings = await getSettings(chatId);
    res.json({ user, wallets, settings });
  });

  // ── REST API: mode (paper | live) ─────────────────────────────────────
  app.post("/api/mode", async (req, res) => {
    const { chat_id, mode } = req.body as { chat_id?: string; mode?: "paper" | "live" };
    if (!chat_id || !mode) return res.status(400).json({ error: "chat_id and mode required" });
    await setTradingMode(chat_id, mode);
    const user = await getUser(chat_id);
    res.json({ ok: true, mode: user?.trading_mode });
  });

  // ── REST API: wallets ─────────────────────────────────────────────────
  app.get("/api/wallets", async (req, res) => {
    const chatId = String(req.query.chat_id ?? req.headers["x-chat-id"]);
    if (!chatId) return res.status(400).json({ error: "chat_id required" });
    const wallets = await listWallets(chatId);
    res.json({ wallets });
  });

  app.post("/api/wallets", async (req, res) => {
    const { chat_id, chain, label, wallet_type, address, api_key } = req.body;
    if (!chat_id || !chain || !wallet_type || !address) {
      return res.status(400).json({ error: "chat_id, chain, wallet_type, address required" });
    }
    await upsertWallet(chat_id, { chain, label, walletType: wallet_type as "cex" | "dex", address, hasApiKey: !!api_key });
    await saveDb();
    res.json({ ok: true });
  });

  // ── REST API: settings ────────────────────────────────────────────────
  app.get("/api/settings", async (req, res) => {
    const chatId = String(req.query.chat_id ?? req.headers["x-chat-id"]);
    if (!chatId) return res.status(400).json({ error: "chat_id required" });
    const settings = await getSettings(chatId);
    res.json({ settings });
  });

  app.put("/api/settings", async (req, res) => {
    const { chat_id, settings } = req.body;
    if (!chat_id) return res.status(400).json({ error: "chat_id required" });
    await setSettings(chat_id, settings);
    await saveDb();
    res.json({ ok: true });
  });

  // ── REST API: watchlist ───────────────────────────────────────────────
  app.get("/api/watchlist", async (req, res) => {
    const chatId = String(req.query.chat_id ?? req.headers["x-chat-id"]);
    if (!chatId) return res.status(400).json({ error: "chat_id required" });
    const items = await listWatchlist(chatId);
    res.json({ items });
  });

  app.post("/api/watchlist", async (req, res) => {
    const { chat_id, symbol, name, chain, source, address } = req.body;
    if (!chat_id || !symbol) return res.status(400).json({ error: "chat_id and symbol required" });
    await addToWatchlist(chat_id, { symbol, name, chain, source, address });
    await saveDb();
    res.json({ ok: true });
  });

  app.delete("/api/watchlist", async (req, res) => {
    const { chat_id, symbol, chain } = req.query;
    if (!chat_id || !symbol) return res.status(400).json({ error: "chat_id and symbol required" });
    await removeFromWatchlist(String(chat_id), String(symbol), chain ? String(chain) : undefined);
    await saveDb();
    res.json({ ok: true });
  });

  // ── REST API: infer (proxied to Vercel Worker) ────────────────────────
  app.post("/api/infer", async (req, res) => {
    const baseUrl = process.env.VERCEL_WORKER_URL;
    if (!baseUrl) return res.status(500).json({ error: "VERCEL_WORKER_URL not configured" });
    try {
      const workerRes = await fetch(`${baseUrl}/api/infer`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Vercel-Health-Key": process.env.VERCEL_WORKER_KEY ?? "",
        },
        body: JSON.stringify(req.body),
      });
      const data = await workerRes.json();
      res.status(workerRes.status).json(data);
    } catch (err: any) {
      res.status(502).json({ error: err.message });
    }
  });

  // ── REST API: gate check ──────────────────────────────────────────────
  app.post("/api/gate/check", async (req, res) => {
    const { chat_id, symbol, side, amount_usd } = req.body;
    if (!chat_id) return res.status(400).json({ error: "chat_id required" });

    const canTrade = breaker.canTrade();
    const dailyLoss = breaker.status.dailyLossUsd;
    const lossStreak = breaker.status.lossStreak;
    const maxDailyLoss = Number(process.env.MAX_DAILY_LOSS_USD ?? 50);
    const maxLossStreak = Number(process.env.MAX_LOSS_STREAK ?? 5);

    const blocked = !canTrade || dailyLoss >= maxDailyLoss || lossStreak >= maxLossStreak;
    res.json({
      allowed: !blocked,
      reason: blocked ? breaker.reason : "OK",
      canTrade,
      dailyLoss,
      lossStreak,
      maxDailyLoss,
      maxLossStreak,
    });
  });

  // ── REST API: breaker ─────────────────────────────────────────────────
  app.get("/api/breaker", async (_req, res) => {
    res.json({
      canTrade: breaker.canTrade(),
      reason: breaker.reason,
      dailyLossUsd: breaker.status.dailyLossUsd,
      lossStreak: breaker.status.lossStreak,
    });
  });

  app.post("/api/breaker", async (req, res) => {
    const { action, reason } = req.body;
    if (action === "trip") {
      breaker.trip(reason ?? "Manual trip via API", "admin");
      await saveDb();
      res.json({ ok: true, tripped: true });
    } else if (action === "reset") {
      breaker.reset();
      await saveDb();
      res.json({ ok: true, tripped: false });
    } else {
      res.status(400).json({ error: "action must be 'trip' or 'reset'" });
    }
  });

  // ── REST API: admin (chat_id-scoped) ─────────────────────────────────
  app.get("/api/admin/status", async (req, res) => {
    const chatId = String(req.headers["x-chat-id"]);
    const adminIds = process.env.ADMIN_CHAT_IDS?.split(",").map((s) => s.trim()) ?? [];
    if (!adminIds.includes(chatId)) return res.status(403).json({ error: "admin required" });
    res.json({
      ok: true,
      killSwitch: !breaker.canTrade(),
      liveTrading: process.env.LIVE_TRADING_ENABLED === "true",
      network: process.env.NETWORK ?? "mainnet",
    });
  });

  app.get("/api/admin/kill-switch", async (req, res) => {
    const chatId = String(req.headers["x-chat-id"]);
    const adminIds = process.env.ADMIN_CHAT_IDS?.split(",").map((s) => s.trim()) ?? [];
    if (!adminIds.includes(chatId)) return res.status(403).json({ error: "admin required" });
    res.json({ enabled: !breaker.canTrade(), reason: breaker.reason });
  });

  app.post("/api/admin/kill-switch", async (req, res) => {
    const chatId = String(req.headers["x-chat-id"]);
    const adminIds = process.env.ADMIN_CHAT_IDS?.split(",").map((s) => s.trim()) ?? [];
    if (!adminIds.includes(chatId)) return res.status(403).json({ error: "admin required" });
    const { enabled } = req.body;
    if (enabled) {
      breaker.trip("Admin kill switch via API", "admin");
    } else {
      breaker.reset();
    }
    await saveDb();
    res.json({ enabled: !breaker.canTrade() });
  });

  // ── Graceful shutdown: save DB ────────────────────────────────────────
  process.on("SIGTERM", async () => {
    await saveDb();
    process.exit(0);
  });
  process.on("SIGINT", async () => {
    await saveDb();
    process.exit(0);
  });

  return app;
}

export default createApp;
