/**
 * Signal Parser - Normalize raw inputs from all sources into a common format
 * Handles: Telegram messages, screenshots (OCR), Twitter posts, website RSS, direct user input
 */

export type SignalSource =
  | "telegram_text"
  | "telegram_image"
  | "telegram_voice"
  | "twitter"
  | "website"
  | "user_input"
  | "whatsapp"
  | "discord"
  | "email";

export type SignalType =
  | "buy"
  | "sell"
  | "hold"
  | "whale"
  | "news"
  | "unknown";

export type ConfidenceLevel = "low" | "medium" | "high" | "critical";

export interface RawSignal {
  id: string;
  source: SignalSource;
  sourceId: string;
  rawText?: string;
  imageUrl?: string;
  voiceUrl?: string;
  metadata?: Record<string, any>;
  receivedAt: string;
  chatId?: string;
}

export interface ParsedSignal {
  id: string;
  source: SignalSource;
  sourceId: string;
  signalType: SignalType;
  symbol: string;
  chain?: string;
  action: "buy" | "sell" | "hold" | "whale_detected" | "news_alert";
  confidence: number;
  confidenceLevel: ConfidenceLevel;
  entryPrice?: number;
  stopLoss?: number;
  takeProfit?: number[];
  positionSize?: number;
  timeframe?: "scalp" | "day" | "swing";
  expiresAt?: string;
  reasoning?: string;
  rawText?: string;
  imageUrl?: string;
  whaleAmountUsd?: number;
  whaleFrom?: string;
  whaleTo?: string;
  whaleTxHash?: string;
  parsedAt: string;
  processed: boolean;
}

export async function parseSignal(raw: RawSignal): Promise<ParsedSignal> {
  const text = raw.rawText || "";
  const imageText = raw.imageUrl ? await extractTextFromImage(raw.imageUrl) : "";
  const combinedText = `${text} ${imageText}`.trim();

  const classification = classifySignal(combinedText);
  const symbol = extractSymbol(combinedText) || "UNKNOWN";
  const chain = extractChain(combinedText);
  const { entryPrice, stopLoss, takeProfit } = extractPriceTargets(combinedText, classification.action);
  const positionSize = extractPositionSize(combinedText);
  const timeframe = extractTimeframe(combinedText);

  let whaleAmountUsd: number | undefined;
  let whaleFrom: string | undefined;
  let whaleTo: string | undefined;
  let whaleTxHash: string | undefined;

  if (classification.action === "whale_detected") {
    const whaleData = extractWhaleData(combinedText);
    whaleAmountUsd = whaleData.amountUsd;
    whaleFrom = whaleData.from;
    whaleTo = whaleData.to;
    whaleTxHash = whaleData.txHash;
  }

  const confidenceScore = calculateConfidence(combinedText, classification, symbol !== "UNKNOWN");
  const confidenceLevel = getConfidenceLevel(confidenceScore);

  return {
    id: raw.id,
    source: raw.source,
    sourceId: raw.sourceId,
    signalType: classification.type,
    symbol,
function classifySignal(text: string): {
  type: SignalType;
  action: ParsedSignal["action"];
  reasoning: string;
} {
  const lower = text.toLowerCase();

  const whaleKeywords = [
    "whale", "large movement", "big buy", "big sell", "accumulating",
    "dumped", "moved", "transferred", "wallet", "exchange inflow", "exchange outflow",
  ];

  const buyKeywords = [
    "buy", "long", "bullish", "moon", "pump", "accumulate", "dip",
    "entry", "target", "call", "signal",
  ];

  const sellKeywords = [
    "sell", "short", "bearish", "dump", "crash", "exit",
    "take profit", "stop loss", "liquidate", "close",
  ];

  const newsKeywords = [
    "news", "announcement", "partnership", "listing", "exchange",
    "regulation", "sec", "etf", "launch", "mainnet",
  ];

  let whaleScore = 0;
  let buyScore = 0;
  let sellScore = 0;
  let newsScore = 0;

  for (const kw of whaleKeywords) {
    if (lower.includes(kw)) whaleScore++;
  }
  for (const kw of buyKeywords) {
    if (lower.includes(kw)) buyScore++;
  }
  for (const kw of sellKeywords) {
    if (lower.includes(kw)) sellScore++;
  }
  for (const kw of newsKeywords) {
    if (lower.includes(kw)) newsScore++;
  }

  const scores = { whale: whaleScore, buy: buyScore, sell: sellScore, news: newsScore };
  const maxScore = Math.max(whaleScore, buyScore, sellScore, newsScore);

  if (maxScore === 0) {
    return { type: "unknown", action: "hold", reasoning: "No clear signal detected" };
  }

  if (scores.whale === maxScore && whaleScore > 0) {
    return {
      type: "whale",
      action: "whale_detected",
      reasoning: "Whale movement detected based on keywords",
    };
  }

  if (scores.news === maxScore && newsScore > 0) {
    return { type: "news", action: "hold", reasoning: "News-related signal" };
  }

  if (scores.buy >= scores.sell && buyScore > 0) {
    return { type: "buy", action: "buy", reasoning: "Buy signal detected" };
  }

  if (sellScore > 0) {
    return { type: "sell", action: "sell", reasoning: "Sell signal detected" };
  }

  return { type: "hold", action: "hold", reasoning: "Neutral signal" };
}

function extractSymbol(text: string): string | null {
  const upper = text.toUpperCase();

  const patterns = [
    /\$([A-Z]{2,10})\b/g,
    /([A-Z]{2,10})\/USDT\b/g,
    /([A-Z]{2,10})USDT\b/g,
    /#([A-Z]{2,10})\b/g,
    /\b(SOL|BTC|ETH|BNB|XRP|ADA|AVAX|DOT|LINK|MATIC|ARB|OP|SUI|SEI|INJ|TIA|PEPE|BONK|WIF|JUP|PYTH|RENDER|FET|AGIX|OCEAN|GRT|LTC|DOGE|TRX|TON|NEAR|FTM|ALGO|ATOM|FIL|ICP|AXS|SAND|MANA|ENJ|CHZ|FLOW|THETA|VET|ICX|ZIL|KSM|EGLD|CELO|BAT|ZRX|REN|SNX|AAVE|COMP|MKR|CRV|SUSY|UMA|BAL|REN|BAND|STORJ|NMR|OCEAN|GRT|BNT|LRC|ANT|KNC|ZRX|REP|GNT|ICN|FUN|NXT|EMR|DRGN|QASH|POWR|CNTR|SNGLS|REQ|MCO|WTC|ICX|ZIL|ONT|QTUM|LSK|WAVES|DCR|NANO|NEO|ETC|ZEC|XMR|DASH|BTG|BCH|BSV|EOS|TRON|ADA|XLM|IOTA|VET|ZIL|ONT|QTUM|LSK|WAVES|DCR|NANO|NEO)\b/g,
  ];

  for (const pattern of patterns) {
    const match = pattern.exec(upper);
    if (match && match[1]) {
      return match[1];
function extractPriceTargets(
  text: string,
  action: ParsedSignal["action"]
): { entryPrice?: number; stopLoss?: number; takeProfit?: number[] } {
  const numbers = text.match(/\d+\.?\d*/g)?.map(Number) || [];
  const result: { entryPrice?: number; stopLoss?: number; takeProfit?: number[] } = {};

  if (numbers.length === 0) return result;

  if (action === "buy") {
    if (numbers.length >= 1) result.entryPrice = numbers[0];
    if (numbers.length >= 2) result.stopLoss = numbers[1];
    if (numbers.length >= 3) result.takeProfit = numbers.slice(2);
  } else if (action === "sell") {
    if (numbers.length >= 1) result.entryPrice = numbers[0];
    if (numbers.length >= 2) result.stopLoss = numbers[1];
    if (numbers.length >= 3) result.takeProfit = numbers.slice(2);
  }

  return result;
}

function extractPositionSize(text: string): number | undefined {
  const patterns = [
    /(\d+\.?\d*)\s*(%|usd|usdc|usdt)\b/gi,
    /(\d+\.?\d*)\s*x\b/gi,
    /(\d+\.?\d*)\s*leverage\b/gi,
  ];

  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match && match[1]) {
      return parseFloat(match[1]);
    }
  }

  return undefined;
}

function extractTimeframe(text: string): "scalp" | "day" | "swing" | undefined {
  const lower = text.toLowerCase();

  if (
    lower.includes("scalp") ||
    lower.includes("1m") ||
    lower.includes("5m") ||
    lower.includes("15m")
  ) {
    return "scalp";
  }

  if (
    lower.includes("day") ||
    lower.includes("1h") ||
    lower.includes("4h") ||
    lower.includes("intraday")
  ) {
    return "day";
  }

  if (
    lower.includes("swing") ||
    lower.includes("1d") ||
    lower.includes("week") ||
    lower.includes("month")
  ) {
    return "swing";
  }

  return undefined;
}

function extractWhaleData(text: string): {
  amountUsd: number | undefined;
  from: string | undefined;
  to: string | undefined;
  txHash: string | undefined;
} {
  const amountMatch = text.match(/\$?(\d[\d,]*(?:\.\d+)?)\s*(million|m|billion|b|k|thousand)?/i);
  const fromMatch = text.match(/from\s+(0x[a-fA-F0-9]{40}|[13][a-km-zA-HJ-NP-Z1-9]{25,34}|[a-zA-Z0-9]{32,44})/i);
  const toMatch = text.match(/to\s+(0x[a-fA-F0-9]{40}|[13][a-km-zA-HJ-NP-Z1-9]{25,34}|[a-zA-Z0-9]{32,44})/i);
  const txMatch = text.match(/tx[:\s]+(0x[a-fA-F0-9]{64}|[a-zA-Z0-9]{32,88})/i);

  let amountUsd: number | undefined;
  if (amountMatch) {
    let val = parseFloat(amountMatch[1].replace(/,/g, ""));
    const mult = amountMatch[2]?.toLowerCase();
    if (mult === "million" || mult === "m") val *= 1_000_000;
    else if (mult === "billion" || mult === "b") val *= 1_000_000_000;
    else if (mult === "k" || mult === "thousand") val *= 1_000;
    amountUsd = val;
  }

  return {
    amountUsd,
    from: fromMatch?.[1],
    to: toMatch?.[1],
    txHash: txMatch?.[1],
  };
}

function calculateConfidence(
  text: string,
  classification: { type: SignalType; action: string; reasoning: string },
  hasSymbol: boolean
): number {
  let score = 50;

  if (classification.action !== "hold" && classification.action !== "unknown") {
    score += 20;
  }

  if (hasSymbol) {
    score += 15;
  }

  const numbers = text.match(/\d+\.?\d*/g)?.length || 0;
  score += Math.min(numbers * 5, 15);

  return Math.min(score, 100);
}

function getConfidenceLevel(score: number): ConfidenceLevel {
  if (score >= 85) return "critical";
  if (score >= 70) return "high";
  if (score >= 50) return "medium";
  return "low";
}

function calculateExpiry(action: ParsedSignal["action"]): string | undefined {
  const now = new Date();

  switch (action) {
    case "buy":
      return new Date(now.getTime() + 60 * 60 * 1000).toISOString();
    case "sell":
      return new Date(now.getTime() + 60 * 60 * 1000).toISOString();
    case "whale_detected":
      return new Date(now.getTime() + 30 * 60 * 1000).toISOString();
    default:
      return new Date(now.getTime() + 60 * 60 * 1000).toISOString();
  }
}
    }
  }

  return null;
}

function extractChain(text: string): string | undefined {
  const lower = text.toLowerCase();
  const chains = [
    "solana", "ethereum", "btc", "bitcoin", "base", "arbitrum", "optimism",
    "polygon", "bsc", "bnb", "sui", "sei", "ton", "near", "fantom", "avax",
    "avalanche", "celo", "arbitrum", "matic",
  ];

  for (const chain of chains) {
    if (lower.includes(chain)) {
      return normalizeChain(chain);
    }
  }

  return undefined;
}

function normalizeChain(chain: string): string | undefined {
  const mapping: Record<string, string> = {
    solana: "solana", ethereum: "ethereum", btc: "bitcoin", bitcoin: "bitcoin",
    base: "base", arbitrum: "arbitrum", optimism: "optimism", polygon: "polygon",
    bsc: "bsc", bnb: "bsc", sui: "sui", sei: "sei", ton: "ton", near: "near",
    fantom: "fantom", avax: "avalanche", avalanche: "avalanche", celo: "celo",
    matic: "polygon",
  };
  return mapping[chain.toLowerCase()];
}
    chain,
    action: classification.action,
    confidence: confidenceScore,
    confidenceLevel,
    entryPrice,
    stopLoss,
    takeProfit,
    positionSize,
    timeframe,
    expiresAt: calculateExpiry(classification.action),
    reasoning: classification.reasoning,
    rawText: combinedText,
    imageUrl: raw.imageUrl,
    whaleAmountUsd,
    whaleFrom,
    whaleTo,
    whaleTxHash,
    parsedAt: new Date().toISOString(),
    processed: false,
  };
}

async function extractTextFromImage(imageUrl: string): Promise<string> {
  // In production, call OCR service (AWS Textract, Google Vision, etc.)
  // Frontend can pre-process images before sending
  return "";
}