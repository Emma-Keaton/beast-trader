import express from "express";
import cors from "cors";
// Stub - telegram bot lives in its own Vercel deployment
const createBot = (token: string) => ({ handleUpdate: async (_update: any) => {} });
import { config } from "./config.js";
import { signalSourcesRouter } from "./routes/signal-sources.js";
import { aiSignalsRouter } from "./routes/ai-signals.js";
import { moneyMovementsRouter } from "./routes/money-movements.js";
import { tradeExecutionsRouter } from "./routes/trade-executions.js";
import { userPreferencesRouter } from "./routes/user-preferences.js";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.use(cors({ origin: true }));
  app.use(express.json({ limit: "256kb" }));

  // Telegram webhook
  const botToken = process.env.BOT_TOKEN;
  if (botToken) {
    const bot = createBot(botToken);
    app.use(`/webhook/${botToken}`, async (req: any, res: any) => {
      if (req.method !== "POST") {
        res.status(405).json({ error: "Method not allowed" });
        return;
      }
      try {
        const update = req.body;
        await bot.handleUpdate(update);
        res.status(200).json({ ok: true });
      } catch (err: any) {
        console.error("[webhook] error:", err instanceof Error ? err.message : err);
        res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
      }
      return;
    });
  }

  // Health check
  app.get("/api/health", async (_req: any, res: any) => {
    res.json({ ok: true, storage: "supabase", bot: "online" });
  });

  // REST API routes (chat_id scoped via header)
  app.use("/api/signal-sources", signalSourcesRouter);
  app.use("/api/ai-signals", aiSignalsRouter);
  app.use("/api/money-movements", moneyMovementsRouter);
  app.use("/api/trade-executions", tradeExecutionsRouter);
  app.use("/api/user-preferences", userPreferencesRouter);

  // Mode toggle
  app.post("/api/mode", async (req: any, res: any) => {
    const { chat_id, mode } = req.body as { chat_id?: string; mode?: "paper" | "live" };
    if (!chat_id || !mode) return res.status(400).json({ error: "chat_id and mode required" });
    // TODO: implement setTradingMode
    res.json({ ok: true, mode });
  });

  return app;
}

export default createApp;