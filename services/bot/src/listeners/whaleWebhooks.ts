/**
 * Whale webhook listeners — push-based, no persistent WebSocket needed.
 *
 * Helius (Solana) and Alchemy/Moralis (EVM chains) POST to these endpoints
 * when a tracked wallet moves funds. The function wakes, parses the tx,
 * classifies buy/sell/unknown, dedupes by signature, and stores in whale_flows.
 */

import type { RequestHandler } from "express";
import { insertRow } from "../storage/queries.js";

const MIN_WHALE_USD = Number(process.env.WHALE_MIN_USD ?? 50_000);

/** Parse a Helius enhanced transaction into whale_flow rows. */
function parseHeliusTx(tx: any, mint: string, symbol: string, priceUsd: number) {
  const rows: any[] = [];
  if (!tx?.signature || !tx?.tokenTransfers) return rows;

  const ts = new Date(Number(tx.timestamp) * 1000).toISOString();
  const isSwap = tx.type === "SWAP" || Boolean(tx.events?.swap);
  const feePayer = tx.feePayer || null;

  for (const t of tx.tokenTransfers) {
    if (t.mint !== mint) continue;
    const amount = Number(t.tokenAmount) || 0;
    if (amount <= 0) continue;
    const usd = amount * priceUsd;
    if (!Number.isFinite(usd) || usd < MIN_WHALE_USD) continue;

    const from = t.fromUserOwner || null;
    const to = t.toUserOwner || null;
    let wallet: string | null = null;
    let side: "buy" | "sell" | "unknown" = "unknown";

    if (isSwap) {
      wallet = feePayer ?? from ?? to;
      if (feePayer && to === feePayer) side = "buy";
      else if (feePayer && from === feePayer) side = "sell";
    } else {
      wallet = from ?? feePayer ?? to;
    }
    if (!wallet) continue;

    rows.push({
      wallet,
      symbol,
      chain: "solana",
      ts,
      side,
      amount_usd: Number(usd.toFixed(2)),
      token_amount: amount,
      tx_signature: tx.signature,
      raw: JSON.stringify(tx),
    });
  }
  return rows;
}

/** Helius webhook handler (Solana). */
export const heliusWebhook: RequestHandler = async (req, res) => {
  try {
    const { transactions, mint, symbol, priceUsd } = req.body as {
      transactions: any[];
      mint: string;
      symbol: string;
      priceUsd: number;
    };

    if (!Array.isArray(transactions)) {
      return res.status(400).json({ error: "transactions array required" });
    }

    let stored = 0;
    for (const tx of transactions) {
      const rows = parseHeliusTx(tx, mint, symbol, priceUsd);
      for (const row of rows) {
        try {
          await insertRow("whale_flows", row);
          stored++;
        } catch {
          // dedup — ignore duplicate inserts
        }
      }
    }

    res.json({ ok: true, stored, received: transactions.length });
  } catch (err: any) {
    console.error("[helius-webhook]", err.message);
    res.status(500).json({ error: err.message });
  }
};

/** Alchemy/Moralis webhook handler (EVM chains). */
export const alchemyWebhook: RequestHandler = async (req, res) => {
  try {
    const { events, chain, symbol, priceUsd } = req.body as {
      events: any[];
      chain: string;
      symbol: string;
      priceUsd: number;
    };

    if (!Array.isArray(events)) {
      return res.status(400).json({ error: "events array required" });
    }

    let stored = 0;
    for (const ev of events) {
      // Alchemy stream event shape varies; normalise to a flow row.
      const hash = ev.hash || ev.transactionHash || ev.txHash;
      const from = ev.from || ev.fromAddress;
      const to = ev.to || ev.toAddress;
      const value = Number(ev.value || ev.amount || 0);
      const usd = value * priceUsd;
      if (!hash || !Number.isFinite(usd) || usd < MIN_WHALE_USD) continue;

      const row = {
        wallet: from,
        symbol,
        chain,
        ts: new Date().toISOString(),
        side: "unknown",
        amount_usd: Number(usd.toFixed(2)),
        token_amount: value,
        tx_signature: hash,
        raw: JSON.stringify(ev),
      };
      try {
        await insertRow("whale_flows", row);
        stored++;
      } catch {
        // dedup
      }
    }

    res.json({ ok: true, stored, received: events.length });
  } catch (err: any) {
    console.error("[alchemy-webhook]", err.message);
    res.status(500).json({ error: err.message });
  }
};

/** CEX whale print handler — REST polled large-trade events posted here. */
export const cexWhaleWebhook: RequestHandler = async (req, res) => {
  try {
    const { trades, symbol, chain, priceUsd } = req.body as {
      trades: any[];
      symbol: string;
      chain: string;
      priceUsd: number;
    };

    if (!Array.isArray(trades)) {
      return res.status(400).json({ error: "trades array required" });
    }

    let stored = 0;
    for (const t of trades) {
      const amount = Number(t.amount || t.qty || 0);
      const usd = amount * priceUsd;
      if (!Number.isFinite(usd) || usd < MIN_WHALE_USD) continue;

      const row = {
        wallet: t.buyer || t.seller || "unknown",
        symbol,
        chain,
        ts: new Date(Number(t.timestamp || Date.now())).toISOString(),
        side: t.side || "unknown",
        amount_usd: Number(usd.toFixed(2)),
        token_amount: amount,
        tx_signature: t.id || t.trade_id || `cex_${Date.now()}`,
        raw: JSON.stringify(t),
      };
      try {
        await insertRow("whale_flows", row);
        stored++;
      } catch {
        // dedup
      }
    }

    res.json({ ok: true, stored, received: trades.length });
  } catch (err: any) {
    console.error("[cex-whale-webhook]", err.message);
    res.status(500).json({ error: err.message });
  }
};
