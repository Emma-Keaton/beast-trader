import { Context } from "grammy";

export async function scanCommand(ctx: Context) {
  await ctx.reply(
    `🔍 <b>Scan Top Performers</b>\n\n` +
    `Use /scan solana — top performers on Solana\n` +
    `Use /scan ethereum — top performers on Ethereum\n` +
    `Use /scan base — top performers on Base\n` +
    `Use /scan arbitrum — top performers on Arbitrum\n` +
    `Use /scan bsc — top performers on BSC\n` +
    `Use /scan polygon — top performers on Polygon\n` +
    `\nData comes from DexScreener + Binance CCXT (100% free).`,
    { parse_mode: "HTML" },
  );
}