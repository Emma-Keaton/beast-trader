import { breaker } from "../risk/circuitBreaker.js";
import { getSettings } from "../storage/queries.js";

/**
 * Trade gate — one chokepoint every order must pass (CEX, DEX, paper, auto-exec).
 *
 * Returns a list of named checks with reasons rather than a bare boolean,
 * so the UI can show exactly what is blocking an order.
 */

export interface GateContext {
  chatId: string;
  symbol: string;
  side: "buy" | "sell";
  notionalUsd: number;
  intent: "live" | "paper";
  exchangeId?: string;
  modelBasis?: "model" | "rules";
  confidence?: number;
  breakerOverride?: { canTrade: () => boolean; reason: string };
}

export interface GateCheck {
  name: string;
  passed: boolean;
  detail: string;
}

export interface GateResult {
  allowed: boolean;
  checks: GateCheck[];
  failures: GateCheck[];
}

const DEFAULT_LIMITS = {
  maxOrderUsd: 100,
  maxTotalExposureUsd: 500,
  maxDailyLossUsd: 50,
  minOrderUsd: 5,
};

function riskProfile(level: number) {
  const profiles = {
    1: { maxOrderUsd: 10, maxDailyLossUsd: 10, maxOpenPositions: 1, minConfidence: 0.75 },
    2: { maxOrderUsd: 25, maxDailyLossUsd: 25, maxOpenPositions: 2, minConfidence: 0.65 },
    3: { maxOrderUsd: 50, maxDailyLossUsd: 50, maxOpenPositions: 3, minConfidence: 0.55 },
    4: { maxOrderUsd: 75, maxDailyLossUsd: 75, maxOpenPositions: 5, minConfidence: 0.50 },
    5: { maxOrderUsd: 100, maxDailyLossUsd: 100, maxOpenPositions: 8, minConfidence: 0.45 },
  } as Record<number, { maxOrderUsd: number; maxDailyLossUsd: number; maxOpenPositions: number; minConfidence: number }>;
  return profiles[level] ?? profiles[3];
}

export async function checkPrerequisites(ctx: GateContext): Promise<GateResult> {
  const checks: GateCheck[] = [];
  const {
    chatId,
    symbol,
    side,
    notionalUsd,
    intent = "live",
    exchangeId,
    modelBasis = "model",
    confidence,
  } = ctx;

  const override = ctx.breakerOverride;
  const globalOk = breaker.canTrade();
  const chatOk = breaker.canTradeForChat(chatId);
  const overrideOk = override ? override.canTrade() : true;
  checks.push({
    name: "circuit_breaker",
    passed: globalOk && chatOk && overrideOk,
    detail: globalOk
      ? chatOk
        ? overrideOk ? "trading is allowed" : (override?.reason ?? "override disabled")
        : "trading blocked for this chat"
      : breaker.reason,
  });

  const norm = normaliseSymbol(symbol);
  checks.push({
    name: "valid_symbol",
    passed: Boolean(norm),
    detail: norm ? `${norm} recognised` : `"${symbol}" is not a tradable pair`,
  });
  checks.push({
    name: "valid_side",
    passed: side === "buy" || side === "sell",
    detail: "side must be buy or sell",
  });
  checks.push({
    name: "valid_amount",
    passed: Number.isFinite(notionalUsd) && notionalUsd > 0,
    detail: "order value must be a positive number",
  });
  if (intent === "live") {
    const settingsRaw: any = (await getSettings(chatId).catch(() => null)) ?? {};
    const settings: Record<string, unknown> = settingsRaw.settings ?? {};
    const tradingMode = (settings.trading_mode as string | undefined) ?? "paper";
    checks.push({
      name: "live_mode",
      passed: tradingMode === "live",
      detail:
        tradingMode === "live"
          ? "live trading switched on"
          : "live trading must be switched on in Settings",
    });

    if (modelBasis === "model") {
      checks.push({
        name: "model_promoted",
        passed: true,
        detail: "model registry check (wired in inference layer)",
      });
    }

    checks.push({
      name: "venue_connected",
      passed: Boolean(exchangeId),
      detail: exchangeId ? `${exchangeId} connected` : "connect a venue in Settings",
    });

    const slider = Number.isFinite(Number(settings.risk_level))
      ? riskProfile(Number(settings.risk_level))
      : null;
    const limits = {
      ...DEFAULT_LIMITS,
      ...(slider
        ? {
            maxOrderUsd: slider.maxOrderUsd,
            minConfidence: slider.minConfidence,
            maxDailyLossUsd: slider.maxDailyLossUsd,
            maxTotalExposureUsd: Number(
              (slider.maxOrderUsd * slider.maxOpenPositions).toFixed(2),
            ),
          }
        : {}),
      ...((settings.risk_limits as Record<string, unknown> | undefined) ?? {}),
    };

    const conf = confidence;
    if (conf !== undefined && Number.isFinite(conf)) {
      const minConf = limits.minConfidence as number | undefined;
      if (minConf !== undefined) {
        checks.push({
          name: "risk_confidence_floor",
          passed: conf >= minConf,
          detail: conf >= minConf
            ? `confidence ${(conf * 100).toFixed(0)}% clears ${(minConf * 100).toFixed(0)}%`
            : `confidence ${(conf * 100).toFixed(0)}% below ${(minConf * 100).toFixed(0)}%`,
        });
      }
    }

    checks.push({
      name: "order_cap",
      passed: notionalUsd <= limits.maxOrderUsd,
      detail: `$${notionalUsd.toFixed(2)} within $${limits.maxOrderUsd} per-trade cap`,
    });

    checks.push({
      name: "min_order",
      passed: notionalUsd >= limits.minOrderUsd,
      detail: `$${notionalUsd.toFixed(2)} above $${limits.minOrderUsd} minimum`,
    });

    checks.push({
      name: "daily_loss_cap",
      passed: breaker.status.dailyLossUsd < limits.maxDailyLossUsd,
      detail: `today's loss $${breaker.status.dailyLossUsd.toFixed(2)} vs $${limits.maxDailyLossUsd} limit`,
    });
  }

  const failures = checks.filter((c) => !c.passed);
  return { allowed: failures.length === 0, checks, failures };
}

export function describeFailures(result: GateResult) {
  return result.failures.map((f) => `${f.name}: ${f.detail}`).join("; ");
}

export function normaliseSymbol(raw: string): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const s = raw.trim().toUpperCase().replace(/[^A-Z0-9/]/g, "");
  if (!s) return null;
  if (s.includes("/")) {
    const [base, quote] = s.split("/");
    return base && quote ? `${base}/${quote}` : null;
  }
  const KNOWN_QUOTES = ["USDT", "USDC", "BUSD", "FDUSD", "TUSD", "DAI", "USD", "BTC", "ETH", "EUR"];
  for (const q of KNOWN_QUOTES) {
    if (s.endsWith(q) && s.length > q.length) return `${s.slice(0, -q.length)}/${q}`;
  }
  return null;
}

