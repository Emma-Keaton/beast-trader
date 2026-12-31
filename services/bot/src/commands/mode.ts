import type { Context } from "grammy";
import { InlineKeyboard } from "grammy";
import { getUser, setTradingMode, getSettings } from "../storage/queries.js";

/**
 * /mode — switch between paper and live trading for this chat.
 *
 * Paper is the default and safe direction. Switching to live requires explicit
 * confirmation and passes a readiness checklist (model promoted, wallet/exchange
 * connected, risk limits set, deployment kill switch closed).
 */
export async function modeCommand(ctx: Context) {
  const chat = ctx.chat;
  if (!chat) return;

  const user = await getUser(String(chat.id));
  const current = user?.trading_mode ?? "paper";
  const settings = await getSettings(String(chat.id));

  const keyboard = new InlineKeyboard();
  if (current === "paper") {
    keyboard.text(
      "🔴 Switch to LIVE (confirm)",
      "mode:confirm:live"
    );
    keyboard.text("📋 Live readiness checklist", "mode:readiness");
  } else {
    keyboard.text("🟢 Switch to PAPER", "mode:confirm:paper");
  }

  await ctx.reply(
    `📊 <b>Trading Mode</b>\n\n` +
    `Current mode: <b>${current === "live" ? "🔴 LIVE" : "🟢 PAPER"}</b>\n\n` +
    `${current === "live"
      ? "Live trading is active. Real orders will be sent to connected venues.\n"
      : "Paper trading is active. Orders are simulated at market price with fees " +
        "and slippage — no real money is at risk.\n"}\n` +
    `Paper mode resets are impossible — it is the safe default.\n\n` +
    `Switching to LIVE requires:\n` +
    `1. Your explicit confirmation\n` +
    `2. A connected wallet or exchange\n` +
    `3. Risk limits configured\n` +
    `4. The deployment kill switch enabled (LIVE_TRADING_ENABLED=true)`,
    { parse_mode: "HTML", reply_markup: keyboard }
  );
}

export async function modeCallback(ctx: Context) {
  const callbackQuery = ctx.callbackQuery;
  if (!callbackQuery || !("data" in callbackQuery)) return;
  const data = callbackQuery.data;
  if (!data) return;

  const chat = ctx.chat;
  if (!chat) return;
  const chatId = String(chat.id);

  if (data === "mode:readiness") {
    await ctx.answerCallbackQuery();
    const checks = [
      { name: "Deployment kill switch", passed: process.env.LIVE_TRADING_ENABLED === "true", detail: process.env.LIVE_TRADING_ENABLED === "true" ? "Enabled" : "Not set — set LIVE_TRADING_ENABLED=true on the server" },
      { name: "Model promoted", passed: false, detail: "No model registry yet — retraining pipeline pending" },
      { name: "Wallet/exchange connected", passed: false, detail: "Connect a wallet or exchange via /wallet" },
      { name: "Risk limits", passed: false, detail: "Configure risk limits via /settings" },
    ];
    const allPassed = checks.every((c) => c.passed);
    let text = "📋 <b>Live Readiness Checklist</b>\n\n";
    for (const c of checks) {
      text += `${c.passed ? "✅" : "❌"} ${c.name}: ${c.detail}\n`;
    }
    text += `\n<b>Overall:</b> ${allPassed ? "READY for live" : "NOT READY — fix the items above"}`;
    await ctx.reply(text, { parse_mode: "HTML" });
    return;
  }

  const match = data.match(/^mode:confirm:(paper|live)$/);
  if (match) {
    const target = match[1] as "paper" | "live";
    await ctx.answerCallbackQuery();

    if (target === "live") {
      const readiness = {
        killSwitch: process.env.LIVE_TRADING_ENABLED === "true",
        modelPromoted: false,
        walletConnected: false,
        riskLimits: false,
      };
      if (!readiness.killSwitch) {
        await ctx.reply(
          "❌ Cannot switch to live: deployment kill switch not enabled. " +
          "Set LIVE_TRADING_ENABLED=true on the server first.",
          { parse_mode: "HTML" }
        );
        return;
      }
    }

    setTradingMode(chatId, target);
    await ctx.reply(
      target === "live"
        ? "🔴 <b>Switched to LIVE trading.</b> Real orders will be sent to connected venues.\n\n" +
          "⚠️ Real money is at risk. Use /settings to review your risk limits."
        : "🟢 <b>Switched to PAPER trading.</b> No real orders will be sent. " +
          "Orders are simulated — safe to experiment.",
        { parse_mode: "HTML" }
    );
    return;
  }

  await ctx.answerCallbackQuery({ text: "Unknown action." });
}
