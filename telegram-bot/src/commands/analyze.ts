import { Context } from "grammy";

export async function analyzeCommand(ctx: Context) {
  await ctx.reply(
    `🧠 <b>Analyze Signal</b>\n\n` +
    `Usage: /analyze SOL\n` +
    `Example: /analyze SOL — analyze SOL/USDT\n` +
    `\nFetches real market data and runs AI inference for a trading signal.\n` +
    `Confidence % and signal (LONG/SHORT/HOLD) returned from ONNX model.\n`,
    { parse_mode: "HTML" },
  );
}