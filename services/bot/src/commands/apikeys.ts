import type { Context } from "grammy";

/**
 * /apikeys — info section showing where and how to get API keys.
 *
 * This is purely educational: no keys are accepted here. Keys are added per-chat
 * through the wallet connection flow and stored encrypted at rest.
 */
export async function apikeysCommand(ctx: Context) {
  await ctx.reply(
    "📖 <b>API Key Info — Where and How to Get Keys</b>\n\n" +
    "The bot uses API keys only for CEX trading. DEX wallets sign transactions " +
    "client-side and never share keys with the bot.\n\n" +

    "<b>━ CEX API Keys ━</b>\n" +
    "These let the bot place spot trades on your behalf on a centralized exchange.\n" +
    "⚠️ Always disable Withdrawals. Spot trading only.\n\n" +

    "<b>Binance</b>\n" +
    "1. Log in → API Management\n" +
    "2. Create API → name it \"beast-trader-bot\"\n" +
    "3. Enable: Spot Trading\n" +
    "4. Disable: Withdrawals\n" +
    "5. (Optional) IP-restrict to your server's IP\n" +
    "6. Copy API Key + Secret → paste into the bot\n" +
    "🔗 https://www.binance.com/en/my/api-management\n\n" +

    "<b>Coinbase</b>\n" +
    "1. Go to Coinbase Advanced\n" +
    "2. Settings → API → Create API Key\n" +
    "3. Select: Spot trading\n" +
    "4. Copy Key + Secret → paste into the bot\n" +
    "🔗 https://advanced.trade.coinbase.com/settings/api\n\n" +

    "<b>Bybit</b>\n" +
    "1. Account → API Management\n" +
    "2. Create API Key → Spot\n" +
    "3. Copy API Key + Secret → paste into the bot\n" +
    "🔗 https://www.bybit.com/en-US/api-management\n\n" +

    "<b>OKX</b>\n" +
    "1. Account → API\n" +
    "2. Create API Key → Spot\n" +
    "3. If asked, set a Passphrase → copy Key + Secret + Passphrase\n" +
    "🔗 https://www.okx.com/account/my-api\n\n" +

    "<b>━ DEX / RPC Keys (for the bot operator) ━</b>\n" +
    "The bot itself may need RPC endpoints to read DEX data and build transactions:\n" +
    "• Solana: Helius (https://helius.dev) — RPC + webhooks\n" +
    "• Ethereum/Base/BSC: Alchemy (https://alchemy.com) or Infura\n" +
    "• Swap quotes: Jupiter (Solana), 1inch or 0x (EVM)\n\n" +

    "<b>━ Security ━</b>\n" +
    "• Keys are encrypted at rest (AES-256-GCM), per chat.\n" +
    "• Keys are never echoed back — the UI only shows “stored” or “not stored.”\n" +
    "• You can revoke a key on the exchange at any time.\n" +
    "• If you suspect a leak, rotate the key immediately on the exchange.\n\n" +
    "Use /wallet to connect your exchange account with these keys.",
    { parse_mode: "HTML" }
  );
}
