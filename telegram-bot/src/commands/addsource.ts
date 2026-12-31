import { Context } from "grammy";
import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;

export async function addSourceCommand(ctx: Context) {
  const chatId = String(ctx.chat?.id);
  const text = ctx.message?.text || "";

  // Parse /addsource @channelname
  const match = text.match(/\/addsource\s+(@?\S+)/);
  if (!match) {
    await ctx.reply(
      "📡 <b>Add Signal Source</b>\n\n" +
      "Usage: /addsource @channelname\n" +
      "Example: /addsource @cryptowhales\n" +
      "Example: /addsource @solanawhales\n\n" +
      "Add a Telegram channel/group as a signal source.",
      { parse_mode: "HTML" }
    );
    return;
  }

  const sourceId = match[1].replace("@", "");

  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    await ctx.reply("❌ Database not configured. Please contact admin.");
    return;
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

  try {
    // Ensure user exists
    const { data: existingUser } = await supabase
      .from("users")
      .select("chat_id")
      .eq("chat_id", chatId)
      .single();

    if (!existingUser) {
      await supabase.from("users").insert({
        chat_id: chatId,
        username: ctx.chat?.username || null,
        first_name: ctx.chat?.first_name || null,
        last_name: ctx.chat?.last_name || null,
        trading_mode: "paper",
      });
    }

    // Add signal source
    const { data, error } = await supabase
      .from("signal_sources")
      .insert({
        chat_id: chatId,
        source_type: "channel",
        source_id: sourceId,
        source_name: sourceId,
        source_url: `https://t.me/${sourceId}`,
        is_active: true,
        trust_score: 50,
        total_signals: 0,
        profitable_signals: 0,
        total_pnl_pct: 0,
        win_rate: 0,
      })
      .select()
      .single();

    if (error) {
      if (error.code === "23505") {
        await ctx.reply(`⚠️ Source @${sourceId} is already added.`);
      } else {
        await ctx.reply(`❌ Failed to add source: ${error.message}`);
      }
      return;
    }

    await ctx.reply(
      `✅ <b>Signal Source Added</b>\n\n` +
      `Channel: @${sourceId}\n` +
      `Trust Score: 50/100 (new source)\n\n` +
      `The AI will now monitor this channel for signals. Use /sources to manage your sources.`,
      { parse_mode: "HTML" }
    );
  } catch (err: any) {
    console.error("[addsource] error:", err);
    await ctx.reply(`❌ Error: ${err.message}`);
  }
}

