import type { Context } from "grammy";

const CHAINS = ["solana", "ethereum", "base", "arbitrum", "bsc", "polygon"];

export async function scanCommand(ctx: Context) {
  const chat = ctx.chat;
  if (!chat) return;

  const args = ctx.match ? ctx.match[0] : "";
  const chain = (args.split(" ")[1] ?? "solana").toLowerCase();

  if (!CHAINS.includes(chain)) {
    await ctx.reply(
      `❌ Unknown chain "${chain}". Supported: ${CHAINS.join(", ")}\n\nUsage: /scan solana`,
      { parse_mode: "HTML" }
    );
    return;
  }

  await ctx.reply("🔍 Scanning top performers…", { parse_mode: "HTML" });

  try {
    const baseUrl = process.env.VERCEL_WORKER_URL;
    if (!baseUrl) {
      await ctx.reply(
        "❌ Vercel worker URL not configured. Set VERCEL_WORKER_URL env var.",
        { parse_mode: "HTML" }
      );
      return;
    }

    const res = await fetch(`${baseUrl}/api/top-performers?chain=${chain}&limit=10`, {
      headers: {
        "X-Vercel-Health-Key": process.env.VERCEL_WORKER_KEY ?? "",
      },
    });
    if (!res.ok) throw new Error(`API returned ${res.status}`);
    const data = await res.json() as { items?: Array<{ symbol: string; score: number; price_change_24h: number | null; volume_24h: number | null }> };
    const items = data.items ?? [];

    if (items.length === 0) {
      await ctx.reply(
        `📊 <b>Top Performers — ${chain.toUpperCase()}</b>\n\nNo data yet. Top performers are populated by the tracking pipeline.`,
        { parse_mode: "HTML" }
      );
      return;
    }

    let text = `📊 <b>Top Performers — ${chain.toUpperCase()}</b>\n\n`;
    for (const item of items) {
      const change = item.price_change_24h ?? 0;
      const emoji = change >= 0 ? "📈" : "📉";
      text += `${emoji} <b>${item.symbol}</b> — score ${item.score} | 24h: ${change >= 0 ? "+" : ""}${change.toFixed(1)}% | Vol: $${((item.volume_24h ?? 0) / 1e6).toFixed(1)}M\n`;
    }
    text += `\nUse /analyze <symbol> for a trading signal on any of these.`;

    await ctx.reply(text, { parse_mode: "HTML" });
  } catch (err: any) {
    await ctx.reply(
      `❌ Scan failed: ${err?.message ?? "unknown error"}`,
      { parse_mode: "HTML" }
    );
  }
}