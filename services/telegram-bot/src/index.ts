import { Bot, Context } from "grammy";
import { startCommand } from "./commands/start.js";
import { walletCommand, walletCallback } from "./commands/wallet.js";
import { modeCommand, modeCallback } from "./commands/mode.js";
import { apikeysCommand } from "./commands/apikeys.js";
import { scanCommand } from "./commands/scan.js";
import { analyzeCommand } from "./commands/analyze.js";
import { backtestCommand } from "./commands/backtest.js";
import { dailyCommand } from "./commands/daily.js";
import { adminCommand, killCommand } from "./commands/admin.js";
import { getDb } from "./storage/db.js";
import { ensureUser } from "./storage/queries.js";

/**
 * Beast-Trader Telegram Bot — Phase 4
 *
 * Telegram Serverless: frontend, scheduler, and state store.
 * Identity layer: chat_id. Every user interaction is scoped by chat.
 * Storage: SQLite via sql.js (pure JS + WASM, works on serverless).
 *
 * Heavy computation (ONNX inference, CEX/DEX execution, whale webhooks)
 * is delegated to the Vercel Worker service.
 */

// Initialize the database on boot (creates tables if missing).
getDb().catch((err) => console.error("[bot] db init failed:", err));

export function createBot(botToken: string) {
  const bot = new Bot<Context>(botToken);

  // Register every chat on first sight.
  bot.use(async (ctx, next) => {
    const chat = ctx.chat;
    if (chat) {
      await ensureUser(String(chat.id), {
        username: chat.username ?? undefined,
        firstName: chat.first_name ?? undefined,
        lastName: chat.last_name ?? undefined,
        languageCode: (chat as any).language_code ?? undefined,
      });
    }
    await next();
  });

  // Commands
  bot.command("start", startCommand);
  bot.command("wallet", walletCommand);
  bot.command("mode", modeCommand);
  bot.command("apikeys", apikeysCommand);
  bot.command("scan", scanCommand);
  bot.command("analyze", analyzeCommand);
  bot.command("backtest", backtestCommand);
  bot.command("daily", dailyCommand);
  bot.command("admin", adminCommand);
  bot.command("kill", killCommand);

  // Callback queries (inline keyboard buttons)
  bot.callbackQuery(/^wallet:/, walletCallback);
  bot.callbackQuery(/^mode:/, modeCallback);

  // Health / fallback
  bot.command("health", async (ctx) => {
    await ctx.reply("✅ Bot is online. SQLite storage initialized.");
  });

  bot.catch((err) => {
    console.error("[bot] error:", err);
  });

  return bot;
}

export { getDb };

// Export for webhook adapter
export const handleUpdate = (bot: Bot<Context>, update: any) => {
  return bot.handleUpdate(update);
};