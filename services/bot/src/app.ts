import express from "express";
import cors from "cors";
import { createBot } from "./index.js";
import { getDb } from "./storage/db.js";
import { webhookCallback } from "grammy";
import {
  ensureUser, getUser, setTradingMode, upsertWallet, listWallets,
  getSettings, setSettings, addToWatchlist, listWatchlist, removeFromWatchlist,
} from "./storage/queries.js";
import {
  heliusWebhook, alchemyWebhook, cexWhaleWebhook,
} from "./listeners/whaleWebhooks.js";
import { recordMovement, isAnomalousMovement } from "./listeners/moneyMovementWatcher.js";
import { updateTopPerformers, getTopPerformers, computeScore } from "./tracking/topPerformers.js";
import { setBot as setPingBot } from "./scheduler/tradePings.js";
import { setBot as setSummaryBot, runDailySummaryCron } from "./scheduler/dailySummary.js";
import { runBacktest } from "./backtest/vectorized.js";
import { loadModel, predictUp, isModelLoaded } from "./inference/onnxLoader.js";
import { breaker } from "./risk/circuitBreaker.js";
import { createAdminRouter } from "./routes/admin.js";
import { checkPrerequisites } from "./execution/gate.js";

export function createApp(botToken: string, miniAppUrl?: string) {
  const app = express();
  app.disable("x-powered-by");
  app.use(cors({ origin: true }));
  app.use(express.json({ limit: "256kb" }));

  const bot = createBot(botToken);
  setPingBot(bot);
  setSummaryBot(bot);

  const wc: any = webhookCallback;
  app.use(`/webhook/${botToken}`, wc(bot));
  app.use("/api/webhooks/whale/helius", heliusWebhook);
  app.use("/api/webhooks/whale/alchemy", alchemyWebhook);
  app.use("/api/webhooks/whale/cex", cexWhaleWebhook);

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
    const chatId = String(req.query.chat_id);
    if (!chatId) return res.status(400).json({ error: "chat_id required" });
    const wallets = await listWallets(chatId);
    res.json({ wallets });
  });

  app.post("/api/wallets", async (req, res) => {
    const { chat_id, chain, label, wallet_type, address, has_api_key } = req.body as {
      chat_id?: string;
      chain?: string;
      label?: string;
      wallet_type?: "cex" | "dex";
      address?: string;
      has_api_key?: boolean;
    };
    if (!chat_id || !chain || !wallet_type || !address) {
      return res.status(400).json({ error: "chat_id, chain, wallet_type, address required" });
    }
    await upsertWallet(chat_id, { chain, label, walletType: wallet_type, address, hasApiKey: has_api_key });
    res.json({ ok: true });
  });

  // ── REST API: settings ────────────────────────────────────────────────
  app.get("/api/settings", async (req, res) => {
    const chatId = String(req.query.chat_id);
    if (!chatId) return res.status(400).json({ error: "chat_id required" });
    const settings = await getSettings(chatId);
    res.json(settings);
  });

  app.put("/api/settings", async (req, res) => {
    const { chat_id, ...settings } = req.body as { chat_id?: string; [key: string]: unknown };
    if (!chat_id) return res.status(400).json({ error: "chat_id required" });
    await setSettings(chat_id, settings);
    res.json({ ok: true });
  });

  // ── REST API: watchlist ───────────────────────────────────────────────
  app.get("/api/watchlist", async (req, res) => {
    const chatId = String(req.query.chat_id);
    if (!chatId) return res.status(400).json({ error: "chat_id required" });
    const items = await listWatchlist(chatId);
    res.json({ items });
  });

  app.post("/api/watchlist", async (req, res) => {
    const { chat_id, symbol, name, chain, source, address } = req.body as {
      chat_id?: string;
      symbol?: string;
      name?: string;
      chain?: string;
      source?: string;
      address?: string;
    };
    if (!chat_id || !symbol) return res.status(400).json({ error: "chat_id and symbol required" });
    await addToWatchlist(chat_id, { symbol, name, chain, source, address });
    res.json({ ok: true });
  });

  app.delete("/api/watchlist", async (req, res) => {
    const { chat_id, symbol, chain } = req.query as { chat_id?: string; symbol?: string; chain?: string };
    if (!chat_id || !symbol) return res.status(400).json({ error: "chat_id and symbol required" });
    await removeFromWatchlist(chat_id, symbol, chain);
    res.json({ ok: true });
  });
  // ── REST API: backtest ────────────────────────────────────────────────
  app.post("/api/backtest", async (req, res) => {
    const { chat_id, symbol, timeframe, candles } = req.body as {
      chat_id?: string;
      symbol?: string;
      timeframe?: string;
      candles?: any[];
    };
    if (!chat_id || !symbol || !timeframe || !Array.isArray(candles)) {
      return res.status(400).json({ error: "chat_id, symbol, timeframe, candles required" });
    }
    const result = runBacktest(
      candles.map((c: any) => ({
        timestamp: c.timestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: c.volume,
      })),
      { symbol, timeframe },
    );
    res.json(result);
  });

  // ── REST API: inference (model signal) ────────────────────────────────
  app.post("/api/infer", async (req, res) => {
    const { chat_id, features } = req.body as { chat_id?: string; features?: number[] };
    if (!chat_id || !Array.isArray(features)) {
      return res.status(400).json({ error: "chat_id and features required" });
    }
    const loaded = isModelLoaded();
    let probability = 0.5;
    if (loaded) {
      probability = await predictUp(features);
    }
    res.json({
      loaded,
      probability,
      signal: probability >= 0.56 ? "LONG" : probability <= 0.44 ? "SHORT" : "HOLD",
    });
  });

  // ── REST API: top performers ──────────────────────────────────────────
  app.get("/api/top-performers", async (req, res) => {
    const chain = String(req.query.chain ?? "solana");
    const limit = Math.max(1, Math.min(50, Number(req.query.limit) || 20));
    const items = await getTopPerformers(chain, limit);
    res.json({ chain, items });
  });

  app.post("/api/top-performers", async (req, res) => {
    const { chain, performers } = req.body as { chain?: string; performers?: any[] };
    if (!chain || !Array.isArray(performers)) {
      return res.status(400).json({ error: "chain and performers required" });
    }
    const mapped = performers.map((p) => ({
      chain,
      symbol: p.symbol,
      score: computeScore({
        volume24h: p.volume24h ?? 0,
        priceChange24h: p.price_change_24h ?? 0,
        liquidityUsd: p.liquidity_usd ?? 0,
        whaleBuyPressure: p.whale_buy_pressure ?? 0,
      }),
      volume_24h: p.volume24h,
      price_change_24h: p.price_change_24h,
      liquidity_usd: p.liquidity_usd,
      whale_buy_pressure: p.whale_buy_pressure,
    }));
    await updateTopPerformers(chain, mapped);
    res.json({ ok: true, count: mapped.length });
  });

  // ── REST API: money movement check ────────────────────────────────────
  app.get("/api/money-movement/check", async (req, res) => {
    const symbol = String(req.query.symbol ?? "");
    const chain = String(req.query.chain ?? "solana");
    if (!symbol) return res.status(400).json({ error: "symbol required" });
    const result = await isAnomalousMovement(symbol, chain);
    res.json(result);
  });

  // ── REST API: circuit breaker ─────────────────────────────────────────
  app.get("/api/breaker", (_req, res) => {
    res.json(breaker.status);
  });

  app.post("/api/breaker/reset", (_req, res) => {
    breaker.reset();
    res.json({ ok: true });
  });

  // ── REST API: trade gate check ────────────────────────────────────────
  app.post("/api/gate/check", async (req, res) => {
    const { chat_id, symbol, side, notional_usd, intent, exchange_id, model_basis, confidence } = req.body as {
      chat_id?: string;
      symbol?: string;
      side?: "buy" | "sell";
      notional_usd?: number;
      intent?: "live" | "paper";
      exchange_id?: string;
      model_basis?: "model" | "rules";
      confidence?: number;
    };
    if (!chat_id || !symbol || !side || notional_usd == null) {
      return res.status(400).json({ error: "chat_id, symbol, side, notional_usd required" });
    }
    const result = await checkPrerequisites({
      chatId: chat_id,
      symbol,
      side,
      notionalUsd: notional_usd,
      intent: intent ?? "paper",
      exchangeId: exchange_id,
      modelBasis: model_basis,
      confidence,
    });
    res.json(result);
  });

  // ── REST API: daily summary trigger (cron) ────────────────────────────
  app.post("/api/cron/daily-summary", async (_req, res) => {
    await runDailySummaryCron();
    res.json({ ok: true });
  });

  // ── Health ────────────────────────────────────────────────────────────
  app.get("/api/health", async (_req, res) => {
    await getDb();
    res.json({
      ok: true,
      storage: "sqlite",
      model_loaded: isModelLoaded(),
      breaker: breaker.status,
      mode: process.env.TRADING_MODE ?? "paper",
    });
  });

  // ── Admin routes ─────────────────────────────────────────────────────
  app.use("/api/admin", createAdminRouter());

  return { app, bot };
}

