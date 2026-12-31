import { Context } from "grammy";
import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;

export async function settingsCommand(ctx: Context) {
  const chatId = String(ctx.chat?.id);

  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    await ctx.reply("❌ Database not configured.");
    return;
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

  try {
    const { data: prefs, error } = await supabase
      .from("user_preferences")
      .select("*")
      .eq("chat_id", chatId)
      .single();

    if (error && error.code !== "PGRST116") {
      await ctx.reply("❌ Failed to load settings.");
      return;
    }

    const p = prefs || {
      min_confidence: 70,
      auto_trade: false,
      notify_on_signals: true,
      notify_on_whales: true,
      max_position_size_usd: 100,
    };

    const autoTrade = p.auto_trade ? "✅ ON" : "❌ OFF";
    const notifySignals = p.notify_on_signals ? "✅ ON" : "❌ OFF";
    const notifyWhales = p.notify_on_whales ? "✅ ON" : "❌ OFF";

    let msg = "⚙️ <b>Settings</b>\n\n";
    msg += `Auto Trading: ${autoTrade}\n`;
    msg += `Min Confidence: ${p.min_confidence || 70}%\n`;
    msg += `Max Position: $${p.max_position_size_usd || 100}\n`;
    msg += `Signal Alerts: ${notifySignals}\n`;
    msg += `Whale Alerts: ${notifyWhales}\n\n`;
    msg += "Commands:\n";
    msg += "• /mode — Switch paper ↔ live trading\n";
    msg += "• /addsource @channel — Add signal source\n";
    msg += "• /sources — View your sources\n";

    await ctx.reply(msg, { parse_mode: "HTML" });
  } catch (err: any) {
    await ctx.reply(`❌ Error: ${err.message}`);
  }
}
