import { Context } from "grammy";

export async function apikeysCommand(ctx: Context) {
  await ctx.reply(
    `📖 <b>API Key Info</b>\n\n` +
    `<b>Binance:</b> API Management → Create API → Spot only → Disable Withdrawals\n` +
    `<b>Coinbase:</b> Advanced → API → Create API Key → Spot trading\n` +
    `<b>Bybit:</b> Account → API Management → Spot\n` +
    `<b>OKX:</b> Account → API → Spot (+ Passphrase if required)\n\n` +
    `⚠️ Always disable Withdrawals. Spot only.\n\n` +
    `Use /wallet to connect your exchange account.`,
    { parse_mode: "HTML" },
  );
}