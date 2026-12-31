import { Context } from "grammy";
import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;

export async function sourcesCommand(ctx: Context) {
  const chatId = String(ctx.chat?.id);

  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    await ctx.reply("❌ Database not configured.");
    return;
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

  try {
    const { data: sources, error } = await supabase
      .from("signal_sources")
      .select("*")
      .eq("chat_id", chatId)
      .eq("is_active", true)
      .order("trust_score", { ascending: false });

    if (error) {
      await ctx.reply(`❌ Failed to load sources.`);
      return;
    }

    if (!sources || sources.length === 0) {
      await ctx.reply("📡 No signal sources yet. Use /addsource @channel to add one.");
      return;
    }

    let msg = "📡 <b>Your Signal Sources</b>\n\n";
    for (const s of sources) {
      const winRate = s.win_rate ? s.win_rate.toFixed(1) : "0.0";
      const totalSignals = s.total_signals || 0;
      const trustScore = s.trust_score || 50;
      const trustBar = "█".repeat(Math.floor(trustScore / 10)) + "░".repeat(10 - Math.floor(trustScore / 10));
      msg += `• @${s.source_id}\n`;
      msg += `  Trust: [${trustBar}] ${trustScore}/100\n`;
      msg += `  Signals: ${totalSignals} | Win Rate: ${winRate}%\n\n`;
    }
    msg += "Use /addsource @channel to add more sources.";

    await ctx.reply(msg, { parse_mode: "HTML" });
  } catch (err: any) {
    await ctx.reply(`❌ Error: ${err.message}`);
  }
}