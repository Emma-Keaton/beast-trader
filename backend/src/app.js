import cors from "cors";
import express from "express";
import { config } from "./config.js";
import { requireDevice } from "./auth.js";
import { rateLimit } from "./core/ratelimit.js";
import { syncSwitches } from "./services/switches.js";
import { refuseBlocked } from "./services/access.js";
import { publicRouter, deviceRouter } from "./routes/index.js";
import { signalsRouter } from "./routes/signals.js";
import { linkRouter, walletRouter } from "./routes/wallet.js";
import { adminRouter } from "./routes/admin.js";
import { cronRouter } from "./routes/cron.js";
import { telegramRouter } from "./routes/telegram.js";

/** The HTTP app, with no listener and no timers, so any host can mount it. */
export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  // One proxy hop in front (Vercel or Render), so req.ip is the real client.
  app.set("trust proxy", 1);
  app.use((_req, res, next) => {
    res.set({ "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cache-Control": "no-store" });
    next();
  });
  app.use(cors({ origin: config.corsOrigins.length ? config.corsOrigins : !config.production }));
  app.use(express.json({ limit: "256kb" }));

  // What the admin opened or closed reaches every server within seconds. Orders check again themselves.
  app.use("/api", (_req, _res, next) => void syncSwitches(5000).finally(next));

  // Machine callers authenticate with their own secrets, before device auth.
  app.use("/api/cron", cronRouter);
  app.use("/api/telegram", telegramRouter);

  app.use("/api/auth", rateLimit({ max: 20 }));
  app.use("/api/link", rateLimit({ max: 60 }), linkRouter);
  app.use("/api", rateLimit({ max: 240 }), publicRouter);
  app.use("/api/admin", requireDevice, adminRouter);
  app.use("/api", requireDevice, refuseBlocked, deviceRouter, signalsRouter, walletRouter);

  app.use((_req, res) => res.status(404).json({ error: "not found" }));
  app.use((err, _req, res, _next) => {
    console.error("[error]", err?.message || err);
    const status = Number(err?.status) || 500;
    res.status(status).json({
      error: status >= 500 ? "Something went wrong on our side. Please try again." : err?.message || "Request failed",
    });
  });
  return app;
}
