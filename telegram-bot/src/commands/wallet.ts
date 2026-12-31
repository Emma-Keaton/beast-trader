import { Context } from "grammy";

export async function walletCommand(ctx: Context) {
  await ctx.reply(
    `🔐 <b>Wallet Connection</b>\n\n` +
    `Connect either a <b>CEX wallet</b> (exchange account via API keys) or a <b>DEX wallet</b> (your own self-custody wallet).\n\n` +
    `🏦 <b>CEX</b> — Binance, Coinbase, Bybit, OKX (Spot only, withdrawals disabled)\n` +
    `🦊 <b>DEX</b> — Phantom, MetaMask, Trust Wallet (you hold the keys)\n\n` +
    `Use /wallet add to connect. No real money moves until you switch to LIVE mode.`,
    { parse_mode: "HTML" },
  );
}