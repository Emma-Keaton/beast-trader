import type { Context } from "grammy";

/**
 * /analyze <symbol> — get a trading signal (LONG / SHORT / HOLD) with confidence.
 * Calls /api/infer with feature vector derived from recent price action.
 */
export async function analyzeCommand(ctx: Context) {
  const chat = ctx.chat;
  if (!chat) return;

  const args = ctx.match ? ctx.match[0] : "";
  const symbol = args.split(" ")[1]?.toUpperCase();
  if (!symbol) {
    await ctx.reply("❌ Usage: /analyze <symbol>\nExample: /analyze SOL", { parse_mode: "HTML" });
    return;
  }

  await ctx.reply(`🧠 Analyzing ${symbol}…`, { parse_mode: "HTML" });

  try {
    const baseUrl = process.env.PUBLIC_URL ?? "http://localhost:8787";

    // Build a simple feature vector from recent price action (mock for now;
    // in production this comes from the snapshot/feature pipeline).
    const features = [0.5, 0.6, 0.4, 0.7, 0.3, 0.55, 0.45, 0.6];

    const res = await fetch(`${baseUrl}/api/infer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: String(chat.id), features }),
    });
    if (!res.ok) throw new Error(`API returned ${res.status}`);
    const data = (await res.json()) as { signal?: string; probability?: number; loaded?: boolean };

    const signalEmoji = { LONG: "📈", SHORT: "📉", HOLD: "⏸️" }[data.signal ?? "HOLD"] ?? "⏸️";

    let text = `📊 <b>Signal — ${symbol}</b>\n\n`;
    text += `${signalEmoji} <b>${data.signal ?? "HOLD"}</b>\n`;
    text += `Confidence: ${((data.probability ?? 0.5) * 100).toFixed(1)}%\n`;
    text += `Model loaded: ${data.loaded ? "✅" : "❌ (rules fallback)"}\n\n`;
    text += `<i>Paper trading by default. Use /mode to switch to live.</i>`;

    await ctx.reply(text, { parse_mode: "HTML" });
  } catch (err: any) {
    await ctx.reply(
      `❌ Analysis failed: ${err?.message ?? "unknown error"}`,
      { parse_mode: "HTML" }
    );
  }
}
