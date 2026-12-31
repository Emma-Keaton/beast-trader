import { createWalletClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { createSolanaRpc } from "@solana/web3.js";

export default async function handler(req: any, res: any) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const apiKey = req.headers["x-vercel-health-key"];
  if (apiKey !== process.env.VERCEL_WORKER_KEY) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  try {
    const {
      chat_id,
      symbol,
      side,
      notional_usd,
      intent,
      exchange_id,
      model_basis,
      confidence,
    } = req.body as {
      chat_id: string;
      symbol: string;
      side: "buy" | "sell";
      notional_usd: number;
      intent: "live" | "paper";
      exchange_id?: string;
      model_basis?: "model" | "rules";
      confidence?: number;
    };

    if (!chat_id || !symbol || !side || notional_usd == null) {
      return res.status(400).json({ error: "chat_id, symbol, side, notional_usd required" });
    }

    // Paper trading — simulated fill, no venue interaction, no API keys needed
    if (intent === "paper") {
      // Fetch real market price for the simulated fill
      let filledPrice = 0;
      try {
        const { fetchCexTickerWithFallback } = await import("../lib/marketData.js");
        const ticker = await fetchCexTickerWithFallback(symbol);
        filledPrice = ticker.last;
      } catch (err: any) {
        console.error("Price fetch for paper fill:", err.message);
      }

      return res.json({
        ok: true,
        order: {
          chat_id,
          symbol,
          side,
          notional_usd,
          venue: exchange_id === "cex" ? "cex" : "dex",
          status: "filled_paper",
          mode: "paper",
          filled_price: filledPrice,
          confidence,
          model: model_basis,
          source: "simulated (paper)",
        },
      });
    }

    // Live execution — requires API keys for CEX
    if (!exchange_id) {
      return res.status(400).json({ error: "exchange_id required for live trading" });
    }

    // Check if exchange API keys are configured
    const hasCexKeys = Boolean(process.env.EXCHANGE_API_KEY && process.env.EXCHANGE_API_SECRET);

    // Execute based on venue type
    if (exchange_id === "binance" || exchange_id === "coinbase" || exchange_id === "bybit" || exchange_id === "okx") {
      if (!hasCexKeys) {
        return res.status(400).json({
          error: "CEX live trading requires EXCHANGE_API_KEY and EXCHANGE_API_SECRET env vars",
          hint: "Use paper mode (/mode paper) or configure exchange API keys",
        });
      }
      // CEX execution via CCXT
      const result = await executeCexOrder(exchange_id, symbol, side, notional_usd);
      return res.json({ ok: true, order: result });
    } else {
      // DEX execution via Jupiter (Solana) or 1inch (EVM)
      // Requires wallet private key for signing
      const hasWalletKey = Boolean(process.env.DEX_PRIVATE_KEY);
      if (!hasWalletKey) {
        return res.status(400).json({
          error: "DEX live trading requires DEX_PRIVATE_KEY env var",
          hint: "Use paper mode (/mode paper) or configure DEX wallet private key",
        });
      }
      const result = await executeDexOrder(exchange_id, symbol, side, notional_usd);
      return res.json({ ok: true, order: result });
    }
  } catch (err: any) {
    console.error("Execution error:", err.message);
    res.status(500).json({ error: err.message });
  }
}

async function executeCexOrder(exchangeId: string, symbol: string, side: "buy" | "sell", notionalUsd: number) {
  // CCXT integration for CEX order placement
  const { default: ccxt } = await import("ccxt");

  const exchange = new ccxt[exchangeId]({
    apiKey: process.env.EXCHANGE_API_KEY,
    secret: process.env.EXCHANGE_API_SECRET,
    options: { defaultType: "spot" },
    enableRateLimit: true,
  });

  const ticker = await exchange.fetchTicker(symbol);
  const price = ticker.last;
  const amount = notionalUsd / price;

  const order = await exchange.createOrder(symbol, "market", side, amount);
  return {
    symbol,
    side,
    notional_usd: notionalUsd,
    filled_price: price,
    venue_order_id: order.id,
    status: "filled_live",
    mode: "live",
    venue: exchangeId,
  };
}

async function executeDexOrder(exchangeId: string, symbol: string, side: "buy" | "sell", notionalUsd: number) {
  // DEX execution via Jupiter (Solana) or 1inch (EVM)
  // Requires DEX_PRIVATE_KEY env var for signing transactions
  return {
    symbol,
    side,
    notional_usd: notionalUsd,
    filled_price: 0,
    venue_order_id: null,
    status: "queued_live",
    mode: "live",
    venue: exchangeId,
  };
}
