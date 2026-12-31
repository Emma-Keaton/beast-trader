/**
 * Signal Classifier - Uses ONNX model to interpret parsed signals
 * Connects to /api/infer on the Vercel Worker for ML inference
 */

import { ParsedSignal } from "./signalParser.js";

export interface ClassifiedSignal extends ParsedSignal {
  mlConfidence: number;
  mlPrediction: "buy" | "sell" | "hold";
  recommendedAction: "execute" | "watch" | "ignore";
  positionSizeUsd?: number;
  riskScore: number;
  expectedHoldTime: "minutes" | "hours" | "days";
  urgency: "low" | "medium" | "high";
}

const INFERENCE_URL = process.env.VERCEL_WORKER_URL || "http://localhost:3000";
const INFERENCE_KEY = process.env.VERCEL_WORKER_KEY || "";

export async function classifySignalWithML(
  signal: ParsedSignal,
  marketData?: {
    price?: number;
    volume24h?: number;
    priceChange24h?: number;
    rsi?: number;
    macd?: number;
  }
): Promise<ClassifiedSignal> {
  const features = buildFeatureVector(signal, marketData);

  let mlResult: { prediction: number; confidence: number };
  try {
    const response = await fetch(`${INFERENCE_URL}/api/infer`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Vercel-Health-Key": INFERENCE_KEY,
      },
      body: JSON.stringify({ features }),
    });

    if (response.ok) {
      const data = await response.json();
      mlResult = {
        prediction: data.predictions?.[0] ?? 0,
        confidence: data.probabilities?.[0]?.[1] ?? 0.5,
      };
    } else {
      mlResult = { prediction: 0, confidence: 0.5 };
    }
  } catch {
    mlResult = { prediction: 0, confidence: 0.5 };
  }

  const mlConfidence = mlResult.confidence * 100;
  const mlPrediction = mlResult.prediction === 1 ? "buy" : mlResult.prediction === -1 ? "sell" : "hold";

  const recommendedAction = getRecommendedAction(signal, mlPrediction, mlConfidence);
  const riskScore = calculateRiskScore(signal, mlPrediction, mlConfidence);
  const positionSizeUsd = calculatePositionSize(signal, mlConfidence, riskScore);
  const expectedHoldTime = getExpectedHoldTime(signal.timeframe);
  const urgency = getUrgency(signal.confidenceLevel, mlConfidence);

  return {
    ...signal,
    mlConfidence,
    mlPrediction,
    recommendedAction,
    positionSizeUsd,
    riskScore,
    expectedHoldTime,
    urgency,
  };
}
}

function buildFeatureVector(
  signal: ParsedSignal,
  marketData?: { price?: number; volume24h?: number; priceChange24h?: number; rsi?: number; macd?: number }
): number[] {
  const f1 = signal.confidence / 100;

  const typeMap: Record<string, number> = { buy: 1, sell: -1, hold: 0, whale: 2, news: 0.5, unknown: 0 };
  const f2 = typeMap[signal.signalType] ?? 0;

  const f3 = (signal.entryPrice || signal.stopLoss || signal.takeProfit?.length) ? 1 : 0;
  const f4 = signal.positionSize ? 1 : 0;
  const f5 = signal.chain ? 1 : 0;
  const f6 = marketData?.priceChange24h ? Math.max(-1, Math.min(1, marketData.priceChange24h / 100)) : 0;
  const f7 = marketData?.rsi ? marketData.rsi / 100 : 0.5;
  const f8 = marketData?.macd ? Math.max(-1, Math.min(1, marketData.macd)) : 0;

  return [f1, f2, f3, f4, f5, f6, f7, f8];
}

function getRecommendedAction(
  signal: ParsedSignal,
  mlPrediction: "buy" | "sell" | "hold",
  mlConfidence: number
): "execute" | "watch" | "ignore" {
  if (signal.action === "whale_detected") {
    return signal.confidenceLevel === "critical" ? "execute" : "watch";
  }

  if (signal.confidenceLevel === "critical" && mlConfidence >= 70) {
    if (signal.action === mlPrediction || mlPrediction === "hold") {
      return "execute";
    }
  }

  if (signal.confidenceLevel === "high" && mlConfidence >= 60) {
    return "watch";
  }

  if (signal.confidenceLevel === "medium") {
    return "watch";
  }

  return "ignore";
}

function calculateRiskScore(
  signal: ParsedSignal,
  mlPrediction: "buy" | "sell" | "hold",
  mlConfidence: number
): number {
  let score = 5;

  if (signal.confidenceLevel === "low") score += 2;
  if (signal.confidenceLevel === "critical") score -= 1;

  if (mlConfidence < 50) score += 2;
  if (mlConfidence > 80) score -= 1;

  if (signal.action === "whale_detected") score += 1;

  if (!signal.entryPrice && !signal.stopLoss) score += 1;

  if (!signal.timeframe) score += 1;

  return Math.max(1, Math.min(10, score));
}

function calculatePositionSize(
  signal: ParsedSignal,
  mlConfidence: number,
  riskScore: number
): number | undefined {
  if (signal.positionSize) {
    return signal.positionSize;
  }

  const baseSize = 100;
  let size = baseSize;

  if (signal.confidenceLevel === "critical") size *= 2;
  if (signal.confidenceLevel === "high") size *= 1.5;
  if (signal.confidenceLevel === "low") size *= 0.5;

  size *= mlConfidence / 100;
  size *= (11 - riskScore) / 10;

  return Math.round(size * 100) / 100;
}

function getExpectedHoldTime(timeframe?: string): "minutes" | "hours" | "days" {
  switch (timeframe) {
    case "scalp":
      return "minutes";
    case "day":
      return "hours";
    case "swing":
      return "days";
    default:
      return "hours";
  }
}

function getUrgency(confidenceLevel: string, mlConfidence: number): "low" | "medium" | "high" {
  if (confidenceLevel === "critical" || mlConfidence >= 85) return "high";
  if (confidenceLevel === "high" || mlConfidence >= 70) return "medium";
  return "low";
}