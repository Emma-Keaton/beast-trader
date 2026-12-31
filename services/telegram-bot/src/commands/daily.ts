import type { Context } from "grammy";

export async function dailyCommand(ctx: Context) {
  const chat = ctx.chat;
  if (!chat) return;

  await ctx.reply("📊 Generating daily summary…", { parse_mode: "HTML" });

  try {
    const baseUrl = process.env.VERCEL_WORKER_URL;
    if (!baseUrl) {
      await ctx.reply(
        "❌ Vercel worker URL not configured. Set VERCEL_WORKER_URL env var.",
        { parse_mode: "HTML" }
      );
      return;
    }

    const res = await fetch(`${baseUrl}/api/cron/daily-summary`, {
      method: "POST",
      headers: {
        "X-Vercel-Health-Key": process.env.VERCEL_WORKER_KEY ?? "",
      },
    });
    if (!res.ok) throw new Error(`API returned ${res.status}`);
    const data = await res.json() as { ok?: boolean };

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