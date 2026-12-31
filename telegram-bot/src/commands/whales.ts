import { Context } from "grammy";
import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;

export async function whalesCommand(ctx: Context) {
  const chatId = String(ctx.chat?.id);

  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    await ctx.reply("❌ Database not configured.");
    return;
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

  try {
    const { data: movements, error } = await supabase
      .from("money_movements")
      .select("*")
      .order("ts", { ascending: false })
      .limit(15);

    if (error) {
      await ctx.reply("❌ Failed to load whale movements.");
      return;
    }

    if (!movements || movements.length === 0) {
      await ctx.reply("🐋 No recent whale movements detected.");
      return;
    }

    let msg = "🐋 <b>Whale Movements</b>\n\n";
    for (const m of movements) {
      const usd = m.amount_usd ? m.amount_usd.toLocaleString() : "?";
      const side = m.side === "inflow" ? "📥 IN" : m.side === "outflow" ? "📤 OUT" : "🔄 MOVE";
      msg += `• ${m.symbol} — ${side}\n`;
      msg += `  Amount: $${usd}\n`;
      msg += `  Chain: ${m.chain}\n\n`;
    }
    msg += "Whale movements can precede major price moves. Use /settings to set alert thresholds.";

    await ctx.reply(msg, { parse_mode: "HTML" });
  } catch (err: any) {
    await ctx.reply(`❌ Error: ${err.message}`);
  }
}
