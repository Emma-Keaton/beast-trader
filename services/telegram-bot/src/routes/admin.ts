import express from "express";
import { isAdmin } from "../middleware/admin.js";
import { breaker } from "../risk/circuitBreaker.js";
import { getDb } from "../storage/db.js";

export function createAdminRouter() {
  const router = express.Router();

  // All admin routes require admin chat_id
  router.use((req, res, next) => {
    const chatId = String(req.headers["x-chat-id"] ?? "");
    if (!isAdmin(chatId)) {
      return res.status(403).json({ error: "admin access required" });
    }
    next();
  });

  // App health & status
  router.get("/status", async (_req, res) => {
    const db = await getDb();
    const users = db.prepare("SELECT COUNT(*) as count FROM users").get() as { count: number };
    const wallets = db.prepare("SELECT COUNT(*) as count FROM user_wallets").get() as { count: number };
    const orders = db.prepare("SELECT COUNT(*) as count FROM orders").get() as { count: number };

    res.json({
      ok: true,
      uptime: process.uptime(),
      mode: process.env.TRADING_MODE ?? "paper",
      live_trading_enabled: process.env.LIVE_TRADING_ENABLED === "true",
      users: users.count,
      wallets: wallets.count,
      orders: orders.count,
      breaker: breaker.status,
      memory: process.memoryUsage(),
    });
  });

  // Kill switch status
  router.get("/kill-switch", (_req, res) => {
    res.json({
      enabled: !breaker.canTrade(),
      reason: breaker.reason,
      tripped_at: breaker.status.trippedAt,
      last_tripped_by: breaker.status.lastTrippedBy,
    });
  });

  // Toggle kill switch
  router.post("/kill-switch", async (req, res) => {
    const { enabled, reason } = req.body as { enabled?: boolean; reason?: string };
    const chatId = String(req.headers["x-chat-id"] ?? "admin");

    if (enabled === true) {
      breaker.trip(reason ?? "Admin kill switch activated", chatId);
    } else if (enabled === false) {
      breaker.reset();
    } else {
      return res.status(400).json({ error: "enabled must be true or false" });
    }

    res.json({
      ok: true,
      enabled: !breaker.canTrade(),
      reason: breaker.reason,
    });
  });

  // Training progress & model metrics
  router.get("/training", async (_req, res) => {
    const db = await getDb();
    const modelRows = db
      .prepare(
        "SELECT id, role, label, created_at, updated_at FROM model_registry ORDER BY updated_at DESC LIMIT 5"
      )
      .all() as Array<{ id: string; role: string; label: string | null; created_at: string; updated_at: string }>;
    const paperCalls = db
      .prepare(
        "SELECT COUNT(*) as total, SUM(CASE WHEN status='settled' THEN 1 ELSE 0 END) as settled FROM paper_calls"
      )
      .get() as { total: number; settled: number };

    res.json({
      model_registry: modelRows,
      paper_calls: {
        total: paperCalls.total,
        settled: paperCalls.settled,
      },
      last_training: null, // populated by CI worker
    });
  });

  // Whale flows (last 24h)
  router.get("/whales", async (_req, res) => {
    const db = await getDb();
    const flows = db
      .prepare(
        "SELECT wallet, symbol, chain, side, amount_usd, ts FROM whale_flows WHERE ts >= datetime('now', '-24 hours') ORDER BY ts DESC LIMIT 50"
      )
      .all() as Array<{ wallet: string; symbol: string | null; chain: string; side: string | null; amount_usd: number | null; ts: string }>;

    res.json({
      count: flows.length,
      flows: flows.map((f) => ({
        wallet: f.wallet,
        symbol: f.symbol,
        chain: f.chain,
        side: f.side,
        amount_usd: f.amount_usd,
        ts: f.ts,
      })),
    });
  });

  // App-wide activity
  router.get("/activity", async (_req, res) => {
    const db = await getDb();
    const recentOrders = db
      .prepare(
        "SELECT symbol, side, mode, status, created_at FROM orders ORDER BY created_at DESC LIMIT 20"
      )
      .all() as Array<{ symbol: string; side: string | null; mode: string | null; status: string | null; created_at: string }>;

    const recentResearch = db
      .prepare(
        "SELECT token, signal, confidence, created_at FROM research_logs ORDER BY created_at DESC LIMIT 20"
      )
      .all() as Array<{ token: string; signal: string | null; confidence: number | null; created_at: string }>;

    res.json({
      recent_orders: recentOrders,
      recent_research: recentResearch,
    });
  });

  // List all users
  router.get("/users", async (_req, res) => {
    const db = await getDb();
    const users = db
      .prepare(
        "SELECT chat_id, username, first_name, last_name, trading_mode, created_at FROM users ORDER BY created_at DESC LIMIT 100"
      )
      .all() as Array<{ chat_id: string; username: string | null; first_name: string | null; last_name: string | null; trading_mode: string; created_at: string }>;

    res.json({
      count: users.length,
      users,
    });
  });

  return router;
}