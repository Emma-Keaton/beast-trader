import { createApp } from "./app.js";

const token = process.env.BOT_TOKEN;
if (!token) {
  console.error("FATAL: BOT_TOKEN is not set. Copy .env.example to .env and fill it in.");
  process.exit(1);
}

const { app, bot } = createApp(token, process.env.MINI_APP_URL);

const port = Number(process.env.PORT || 8787);

// Initialize DB before listening.
import("./storage/db.js")
  .then(() => {
    app.listen(port, () => {
      console.log(`[beast-trader] API server :${port}`);
      console.log(`[beast-trader] Telegram webhook: /webhook/${token}`);
      console.log(`[beast-trader] LIVE_TRADING_ENABLED=${process.env.LIVE_TRADING_ENABLED ?? "false"}`);
    });
  })
  .catch((err) => {
    console.error("[beast-trader] db init failed:", err);
    process.exit(1);
  });

// Graceful shutdown
process.once("SIGINT", () => bot.stop());
process.once("SIGTERM", () => bot.stop());
