import { Router } from "express";
import { config } from "../config.js";
import { safeEqual } from "../auth.js";
import { handleUpdate } from "../services/telegram.js";

export const telegramRouter = Router();

telegramRouter.post("/webhook", async (req, res) => {
  const { webhookSecret } = config.telegram;
  if (!webhookSecret || !safeEqual(req.get("X-Telegram-Bot-Api-Secret-Token"), webhookSecret)) {
    return res.status(401).json({ error: "unauthorized" });
  }
  try {
    const reply = await handleUpdate(req.body ?? {});
    res.json(reply ?? {});
  } catch (err) {
    // 200 on purpose: any other status makes Telegram resend the update, and a
    // message that fails once would be retried for a day.
    console.error("[telegram] update failed:", err.message);
    res.json({});
  }
});
