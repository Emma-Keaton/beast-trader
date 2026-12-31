import type { Context } from "grammy";
import { isAdmin } from "../middleware/admin.js";
import { breaker } from "../risk/circuitBreaker.js";

/**
 * /admin — admin dashboard (admin-only).
 * Shows app status, breaker state, and quick links.
 */
export async function adminCommand(ctx: Context) {
  const chat = ctx.chat;
  if (!chat) return;
  if (!isAdmin(String(chat.id))) {
    await ctx.reply("❌ Admin access required.");
    return;
  }

  const enabled = !breaker.canTrade();
  await ctx.reply(
    `🔧 <b>Admin Dashboard</b>\n\n` +
    `Kill Switch: ${enabled ? "🔴 TRIPPED" : "🟢 ACTIVE"}\n` +
    `Reason: ${breaker.reason}\n\n` +
    `Commands:\n` +
    `• /kill on — halt all trading\n` +
    `• /kill off — resume trading\n` +
    `• /status — full system status`,
    { parse_mode: "HTML" }
  );
}

/**
 * /kill on|off — emergency kill switch toggle (admin-only).
 */
export async function killCommand(ctx: Context) {
  const chat = ctx.chat;
  if (!chat) return;
  if (!isAdmin(String(chat.id))) {
    await ctx.reply("❌ Admin access required.");
    return;
  }

  const args = ctx.match ? ctx.match[0] : "";
  const action = args.split(" ")[1]?.toLowerCase();

  if (action === "on") {
    breaker.trip("Emergency kill switch activated via /kill on", String(chat.id));
    await ctx.reply(
      "🔴 <b>Kill Switch ACTIVATED</b>\n\nAll trading halted for all users.\nUse /kill off to resume.",
      { parse_mode: "HTML" }
    );
  } else if (action === "off") {
    breaker.reset();
    await ctx.reply(
      "🟢 <b>Kill Switch DEACTIVATED</b>\n\nTrading re-enabled for all users.",
      { parse_mode: "HTML" }
    );
  } else {
    const enabled = !breaker.canTrade();
    await ctx.reply(
      `Usage: /kill on|off\n\nCurrent: ${enabled ? "🔴 TRIPPED" : "🟢 ACTIVE"}`,
      { parse_mode: "HTML" }
    );
  }
}
