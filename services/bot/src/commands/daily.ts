import type { Context } from "grammy";

/**
 * /daily — trigger today's daily summary (P&L, win rate, top/bottom trades,
 * whale activity, top performers).
 */
export async function dailyCommand(ctx: Context) {
  const chat = ctx.chat;
  if (!chat) return;

  await ctx.reply("📊 Generating daily summary…", { parse_mode: "HTML" });

  try {
    const baseUrl = process.env.PUBLIC_URL ?? "http://localhost:8787";

    const res = await fetch(`${baseUrl}/api/cron/daily-summary`, {
      method: "POST",
    });
    if (!res.ok) throw new Error(`API returned ${res.status}`);
    const data = (await res.json()) as { ok: boolean };

    await ctx.reply(
      `✅ Daily summary generated.\n\n${data.ok ? "Summary sent to your chat." : "Check logs for details."}`,
      { parse_mode: "HTML" }
    );
  } catch (err: any) {
    await ctx.reply(
      `❌ Daily summary failed: ${err?.message ?? "unknown error"}`,
      { parse_mode: "HTML" }
    );
  }
}
