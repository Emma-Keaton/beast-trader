import type { Context } from "grammy";
import { InlineKeyboard } from "grammy";
import {
  ensureUser,
  upsertWallet,
  listWallets,
} from "../storage/queries.js";

const DEX_WALLETS = [
  { name: "Phantom", chain: "solana", scheme: "phantom-app://",
    appStore: "https://apps.apple.com/app/phantom/id1466794200",
    playStore: "https://play.google.com/store/apps/details?id=com.phantom.app" },
  { name: "Solflare", chain: "solana", scheme: "solflare://",
    appStore: "https://apps.apple.com/app/solflare/id1457435139",
    playStore: "https://play.google.com/store/apps/details?id=com.solflare.app" },
  { name: "MetaMask", chain: "ethereum", scheme: "metamask://",
    appStore: "https://apps.apple.com/app/metamask/id1438144202",
    playStore: "https://play.google.com/store/apps/details?id=io.metamask" },
  { name: "Trust Wallet", chain: "multi", scheme: "trust://",
    appStore: "https://apps.apple.com/app/trust-wallet/id1288339409",
    playStore: "https://play.google.com/store/apps/details?id=com.wallet.crypto.trustapp" },
] as const;

const CEX_VENUES = [
  { id: "binance", label: "Binance", note: "Spot trading, API key + secret" },
  { id: "coinbase", label: "Coinbase", note: "Spot trading, API key + secret" },
  { id: "bybit", label: "Bybit", note: "Spot trading, API key + secret" },
  { id: "okx", label: "OKX", note: "Spot trading, API key + secret + passphrase" },
] as const;

export async function walletCommand(ctx: Context) {
  const chat = ctx.chat;
  if (!chat) return;
  await ensureUser(String(chat.id));

  const wallets = await listWallets(String(chat.id));

  let text = "🔐 <b>Wallet Connection</b>\n\n";
  text +=
    "Connect either a <b>CEX wallet</b> (exchange account via API keys) or a " +
    "<b>DEX wallet</b> (your own self-custody wallet that signs transactions).\n\n";

  if (wallets.length === 0) {
    text += "No wallets connected yet.\n\n";
  } else {
    text += "<b>Connected wallets:</b>\n";
    for (const w of wallets) {
      const typeLabel =
        w.wallet_type === "cex" ? "🏦 CEX" : "🦊 DEX";
      const hasKey = w.has_api_key ? " • API key stored" : "";
      text += `• ${typeLabel} ${w.chain.toUpperCase()} — ${w.address.slice(0, 6)}…${w.address.slice(-4)}${hasKey}\n`;
    }
    text += "\n";
  }

  text += "<b>Add a wallet:</b>\n\n";

  const keyboard = new InlineKeyboard();

  text += "<b>DEX wallet (you hold the keys)</b>\n";
  text += "The bot builds an unsigned transaction; your wallet app opens to sign it.\n\n";
  for (const w of DEX_WALLETS) {
    text += `• ${w.name} (${w.chain})\n`;
    keyboard.text(
      `Connect ${w.name}`,
      `wallet:dex:${w.chain}:${w.name.toLowerCase().replace(/\s/g, "")}`
    );
  }

  text += "\n<b>CEX wallet (exchange holds your funds)</b>\n";
  text += "Connect via API keys (spot only, withdrawals disabled recommended).\n\n";
  for (const v of CEX_VENUES) {
    text += `• ${v.label} — ${v.note}\n`;
    keyboard.text(
      `Connect ${v.label}`,
      `wallet:cex:${v.id}`
    );
  }

  keyboard.text("📖 How to get API keys", "apikeys:info");
  keyboard.text("❓ CEX vs DEX explained", "wallet:explain");

  await ctx.reply(text, {
    parse_mode: "HTML",
    reply_markup: keyboard,
  });
}

export async function walletCallback(ctx: Context) {
  const callbackQuery = ctx.callbackQuery;
  if (!callbackQuery || !("data" in callbackQuery)) return;
  const data = callbackQuery.data;
  if (!data) return;

  if (data === "wallet:explain") {
    await ctx.answerCallbackQuery();
    await ctx.reply(
      "🏦 <b>CEX wallet</b> (e.g. Binance, Coinbase)\n" +
      "• You create an account on a centralized exchange.\n" +
      "• The exchange holds your crypto — you do not hold the private keys.\n" +
      "• You connect by giving the bot an API key + secret (spot trading only).\n" +
      "• The bot can place trades for you automatically.\n" +
      "• Risk: if the exchange is compromised or your key leaks, funds are at risk.\n\n" +
      "🦊 <b>DEX wallet</b> (e.g. Phantom, MetaMask, Trust Wallet)\n" +
      "• You install a wallet app and hold your own private keys.\n" +
      "• No exchange holds your funds — only you can sign transactions.\n" +
      "• The bot builds a transaction; your wallet app opens for you to sign.\n" +
      "• The bot never sees your private key or seed phrase.\n" +
      "• Risk: if you lose your seed phrase, your funds are gone forever.\n\n" +
      "Choose CEX if you want convenience and are comfortable trusting an exchange.\n" +
      "Choose DEX if you want self-custody and don't mind signing each transaction.",
      { parse_mode: "HTML" }
    );
    return;
  }

  if (data === "apikeys:info") {
    await ctx.answerCallbackQuery();
    await ctx.reply(
      "📖 <b>Where to get API keys</b>\n\n" +
      "<b>Binance:</b> Binance → API Management → Create API → Enable Spot Trading → " +
      "Disable Withdrawals → Copy API Key + Secret.\n" +
      "https://www.binance.com/en/my/api-management\n\n" +
      "<b>Coinbase:</b> Coinbase Advanced → API → Create API Key → Spot trading → " +
      "Copy Key + Secret.\n" +
      "https://advanced.trade.coinbase.com/settings/api\n\n" +
      "<b>Bybit:</b> Bybit → API Management → Create API → Spot → Copy Key + Secret.\n" +
      "https://www.bybit.com/en-US/api-management\n\n" +
      "<b>OKX:</b> OKX → API → Create API Key → Spot (add Passphrase if required) → Copy all three.\n" +
      "https://www.okx.com/account/my-api\n\n" +
      "Paste the key into the bot when prompted. Withdrawals should stay DISABLED.",
      { parse_mode: "HTML" }
    );
    return;
  }

  const dexMatch = data.match(/^wallet:dex:(\w+):(.+)$/);
  if (dexMatch) {
    const [, chain, walletName] = dexMatch;
    const wallet = DEX_WALLETS.find(
      (w) => w.chain === chain && w.name.toLowerCase().replace(/\s/g, "") === walletName
    );
    if (!wallet) {
      await ctx.answerCallbackQuery({ text: "Wallet not found." });
      return;
    }
    await ctx.answerCallbackQuery();
    await ctx.reply(
      `🦊 <b>Connect ${wallet.name}</b>\n\n` +
      `Tap the link below to open ${wallet.name} and connect your ${chain.toUpperCase()} wallet.\n\n` +
      `<a href="${wallet.scheme}">${wallet.name} app link</a>\n\n` +
      `If the app is not installed, download it:\n` +
      `• iOS: ${wallet.appStore}\n` +
      `• Android: ${wallet.playStore}\n\n` +
      `<i>After connecting in your wallet app, send your wallet address to the bot to register it.</i>`,
      { parse_mode: "HTML" }
    );
    return;
  }

  const cexMatch = data.match(/^wallet:cex:(\w+)$/);
  if (cexMatch) {
    const [, exchangeId] = cexMatch;
    const venue = CEX_VENUES.find((v) => v.id === exchangeId);
    if (!venue) {
      await ctx.answerCallbackQuery({ text: "Venue not found." });
      return;
    }
    await ctx.answerCallbackQuery();
    await ctx.reply(
      `🏦 <b>Connect ${venue.label}</b>\n\n` +
      `1. Create an API key on ${venue.label} (see /apikeys for step-by-step).\n` +
      `2. Enable Spot Trading only — keep Withdrawals DISABLED.\n` +
      `3. Send your API key and secret to the bot when prompted.\n\n` +
      `The key is encrypted at rest and never shown back to you.\n\n` +
      `To proceed, use: /wallet add cex ${exchangeId}`,
      { parse_mode: "HTML" }
    );
    return;
  }

  await ctx.answerCallbackQuery({ text: "Unknown action." });
}

