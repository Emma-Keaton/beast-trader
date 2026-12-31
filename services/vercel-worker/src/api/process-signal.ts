/**
 * Process Signal API - Receive raw signals, parse, classify with ML, return structured data
 * Called by: Telegram bot, frontend, external webhooks
 */

import { ParsedSignal } from "../lib/signalParser.js";
import { classifySignalWithML, ClassifiedSignal } from "../lib/signalClassifier.js";

export interface ProcessSignalRequest {
  source: ParsedSignal["source"];
  sourceId: string;
  rawText?: string;
  imageUrl?: string;
  voiceUrl?: string;
  metadata?: Record<string, any>;
  chatId?: string;
  marketData?: {
    price?: number;
    volume24h?: number;
    priceChange24h?: number;
    rsi?: number;
    macd?: number;
  };
}

export interface ProcessSignalResponse {
  signal: ClassifiedSignal;
  shouldExecute: boolean;
  executorPayload?: {
    symbol: string;
    side: "buy" | "sell";
    amountUsd?: number;
    entryPrice?: number;
    stopLoss?: number;
    takeProfit?: number[];
    chain?: string;
    timeframe?: "scalp" | "day" | "swing";
    reason: string;
    confidence: number;
    riskScore: number;
  };
}

export default async function handler(req: any, res: any) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }

  const authKey = req.headers["x-vercel-health-key"] || req.headers["authorization"];
  const expectedKey = process.env.VERCEL_WORKER_KEY;
  if (authKey !== expectedKey) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  try {
    const body: ProcessSignalRequest = req.body;

    if (!body.source || !body.sourceId) {
      res.status(400).json({ error: "source and sourceId are required" });
      return;
    }

    const rawSignal: ParsedSignal = {
      id: `${body.source}-${body.sourceId}-${Date.now()}`,
      source: body.source as ParsedSignal["source"],
      sourceId: body.sourceId,
      rawText: body.rawText,
      imageUrl: body.imageUrl,
      voiceUrl: body.voiceUrl,
      metadata: body.metadata,
      receivedAt: new Date().toISOString(),
      chatId: body.chatId,
    };

    const parsed: ParsedSignal = await parseSignal(rawSignal);
    const classified: ClassifiedSignal = await classifySignalWithML(parsed, body.marketData);

    const shouldExecute =
      classified.recommendedAction === "execute" &&
      classified.confidenceLevel !== "low" &&
      classified.action !== "hold" &&
      classified.action !== "news_alert";

    let executorPayload: ProcessSignalResponse["executorPayload"] | undefined;

    if (shouldExecute && classified.action in ("buy", "sell")) {
      executorPayload = {
        symbol: classified.symbol,
        side: classified.action,
        amountUsd: classified.positionSizeUsd,
        entryPrice: classified.entryPrice,
        stopLoss: classified.stopLoss,
        takeProfit: classified.takeProfit,
        chain: classified.chain,
        timeframe: classified.timeframe,
        reason: classified.reasoning || "AI signal",
        confidence: classified.confidence,
        riskScore: classified.riskScore,
      };
    }

    res.status(200).json({
      signal: classified,
      shouldExecute,
      executorPayload,
    });
  } catch (err: any) {
    console.error("[process-signal] error:", err);
    res.status(500).json({ error: err.message || "Internal server error" });
  }
}

async function parseSignal(raw: any): Promise<ParsedSignal> {
  const text = raw.rawText || "";
  const upper = text.toUpperCase();

  let action: ParsedSignal["action"] = "hold";
  let type: ParsedSignal["signalType"] = "unknown";
  let reasoning = "No clear signal detected";

  const buyKeywords = ["buy", "long", "bullish", "moon", "pump", "accumulate", "dip", "entry", "target", "call", "signal"];
  const sellKeywords = ["sell", "short", "bearish", "dump", "crash", "exit", "take profit", "stop loss", "liquidate", "close"];
  const whaleKeywords = ["whale", "large movement", "big buy", "big sell", "accumulating", "dumped", "moved", "transferred", "wallet"];

  const buyScore = buyKeywords.filter(kw => text.toLowerCase().includes(kw)).length;
  const sellScore = sellKeywords.filter(kw => text.toLowerCase().includes(kw)).length;
  const whaleScore = whaleKeywords.filter(kw => text.toLowerCase().includes(kw)).length;

  if (whaleScore > 0 && whaleScore >= buyScore && whaleScore >= sellScore) {
    action = "whale_detected";
    type = "whale";
    reasoning = "Whale movement detected";
  } else if (buyScore >= sellScore && buyScore > 0) {
    action = "buy";
    type = "buy";
    reasoning = "Buy signal detected";
  } else if (sellScore > 0) {
    action = "sell";
    type = "sell";
    reasoning = "Sell signal detected";
  }

  const symbolMatch = text.match(/\$([A-Z]{2,10})\b/) || text.match(/([A-Z]{2,10})\/USDT\b/);
  const symbol = symbolMatch ? symbolMatch[1] : "UNKNOWN";

  const numbers = text.match(/\d+\.?\d*/g)?.map(Number) || [];
  const entryPrice = numbers.length >= 1 ? numbers[0] : undefined;
  const stopLoss = numbers.length >= 2 ? numbers[1] : undefined;
  const takeProfit = numbers.length >= 3 ? numbers.slice(2) : undefined;

  const confidence = Math.min(50 + (buyScore + sellScore + whaleScore) * 10 + (symbol !== "UNKNOWN" ? 15 : 0), 100);
  const confidenceLevel = confidence >= 85 ? "critical" : confidence >= 70 ? "high" : confidence >= 50 ? "medium" : "low";

  return {
    id: raw.id,
    source: raw.source,
    sourceId: raw.sourceId,
    signalType: type,
    symbol,
    chain: undefined,
    action,
    confidence,
    confidenceLevel,
    entryPrice,
    stopLoss,
    takeProfit,
    positionSize: undefined,
    timeframe: undefined,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    reasoning,
    rawText: text,
    imageUrl: raw.imageUrl,
    whaleAmountUsd: undefined,
    whaleFrom: undefined,
    whaleTo: undefined,
    whaleTxHash: undefined,
    parsedAt: new Date().toISOString(),
    processed: false,
  };
}