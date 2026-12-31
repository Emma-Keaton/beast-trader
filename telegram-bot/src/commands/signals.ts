import { Context } from "grammy";
import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;

export async function signalsCommand(ctx: Context) {
  const chatId = String(ctx.chat?.id);

  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    await ctx.reply("❌ Database not configured.");
    return;
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

  try {
    const { data: signals, error } = await supabase
      .from("ai_signals")
      .select("*")
      .eq("chat_id", chatId)
      .eq("executed", false)
      .order("confidence", { ascending: false })
      .limit(20);

    if (error) {
      await ctx.reply("❌ Failed to load signals.");
      return;
    }

    if (!signals || signals.length === 0) {
      await ctx.reply("📊 No active AI signals. Use /scan to generate signals.");
      return;
    }

    let msg = "📊 <b>Active AI Signals</b>\n\n";
    for (const s of signals) {
      const conf = s.confidence ? s.confidence.toFixed(0) : "0";
      const side = s.side === "buy" ? "🟢 BUY" : s.side === "sell" ? "🔴 SELL" : "🟡 HOLD";
      const risk = s.risk_score || 5;
      const riskBar = "🔴".repeat(risk) + "⚪".repeat(10 - risk);
      msg += `• ${s.symbol} — ${side}\n`;
      msg += `  Confidence: ${conf}% | Risk: ${riskBar}\n`;
      msg += `  Entry: ${s.entry_price ? s.entry_price.toString() : "Market"}\n\n`;
    }
    msg += "Signals are AI-generated predictions. Use /mode to enable auto-trading.";

    await ctx.reply(msg, { parse_mode: "HTML" });
  } catch (err: any) {
    await ctx.reply(`❌ Error: ${err.message}`);
  }
}
