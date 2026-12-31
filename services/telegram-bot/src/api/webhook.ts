import { createBot } from "../index.js";

const botToken = process.env.BOT_TOKEN;
if (!botToken) throw new Error("BOT_TOKEN not configured");

const bot = createBot(botToken);

// Initialize bot info on module load
let botInitialized = false;
async function ensureBotInit() {
  if (!botInitialized) {
    try {
      await bot.init();
      botInitialized = true;
      console.log("[webhook] bot initialized successfully");
    } catch (err: any) {
      console.error("[webhook] bot init failed:", err.message);
      throw err;
    }
  }
}

export default async function handler(req: any, res: any) {
  // Handle Telegram webhook updates
  if (req.method === "POST" && req.url?.includes("/webhook/")) {
    const update = req.body;
    try {
      console.log("[webhook] received update_id:", update?.update_id);
      await ensureBotInit();
      await bot.handleUpdate(update);
      res.status(200).json({ ok: true });
    } catch (err: any) {
      console.error("[webhook] error message:", err?.message);
      console.error("[webhook] error stack:", err?.stack);
      res.status(500).json({ error: err?.message ?? "Unknown error" });
    }
    return;
  }

  // Route everything else to a simple 404
  res.status(404).json({ error: "Not found" });
}