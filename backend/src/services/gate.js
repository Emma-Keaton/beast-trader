/**
 * The trade gate — one chokepoint every order must pass.
 *
 * Adapted from `app/services/trade_gate.py` in E:\Projects\jasper-trades. The
 * design worth copying is that it is a *single* function every execution route
 * calls, and it returns a list of named checks with reasons rather than a bare
 * boolean. When an order is refused, the user is told which specific thing is
 * missing, not "trade rejected".
 *
 * That matters more than it sounds. With a poller, a manual trade button, a
 * reconnect flow and a scheduled rebalance all in one app, per-route checks
 * drift apart, and whichever route has the weakest checks becomes the way in.
 * Centralising it means a new execution path inherits the full set by
 * construction, rather than by remembering to re-implement it.
 *
 * Checks run cheapest-and-most-decisive first:
 *   1. circuit breaker open?     — the global kill switch
 *   2. sanity: side, amount, symbol
 *   3. mode is live              — paper is the default and stays that way
 *   4. a connected exchange or Beast wallet
 *   5. the model is promoted     — no unproven model trades on its own
 *   6. position caps and daily loss limit
 *
 * The full set is returned even on success, so the UI can show what passed.
 */

import { getBreaker } from "../ml/circuit.js";
import { canAutoTrade } from "../ml/registry.js";
import { standings } from "./lab.js";
import { practiceRecord } from "./practice.js";
import { readCredentials, normaliseSymbol } from "./exchange.js";
import { getSettings } from "../store.js";
import { liveTradingEnabled } from "./executor.js";
import { riskProfile } from "../ml/riskprofile.js";
import { walletConnected, walletFor } from "./onchain/wallet.js";
import { practiceCap, practiceScale } from "./practiceAccount.js";
import { syncSafety } from "./safety.js";
import { isTester } from "./access.js";
import { GUARD, moneyChecks, startUsd } from "./guard.js";
import { funds } from "./funds.js";

const add = (checks, name, passed, detail) => checks.push({ name, passed: Boolean(passed), detail });

/** Settled signals a source needs before it may trade live unattended. */
export const SOURCE_MIN_SETTLED = 20;

/** Caps a live order must respect, overridable per device. */
export const DEFAULT_LIMITS = {
  maxOrderUsd: 100,
  maxTotalExposureUsd: 500,
  maxDailyLossUsd: 50,
  // Below this the fee eats the edge, so there is no point trading.
  minOrderUsd: 5,
};

/**
 * The limits one order must respect. The risk slider sets them, and limits the
 * user set by hand win. A practice balance above $1,000 has them grow with it.
 */
export function limitsFor(settings = {}, mode = "live", venue = "cex") {
  const slider = Number.isFinite(settings.risk_level) ? riskProfile(settings.risk_level) : null;
  const limits = {
    ...DEFAULT_LIMITS,
    ...(slider
      ? {
          maxOrderUsd: slider.maxOrderUsd,
          minConfidence: slider.minConfidence,
          maxDailyLossUsd: slider.maxDailyLossUsd,
          // Total exposure is the sum of the per-trade cap and the open-position
          // count, so both sides of the slider constrain it. Exposure is the real
          // risk: five $500 trades is a very different account from one.
          maxTotalExposureUsd: Number((slider.maxOrderUsd * slider.maxOpenPositions).toFixed(2)),
        }
      : {}),
    ...(settings.risk_limits ?? {}),
  };
  if (mode === "live") return limits;
  const scale = practiceScale(settings);
  return {
    ...limits,
    maxOrderUsd: practiceCap(limits.maxOrderUsd, settings, venue === "dex"),
    maxTotalExposureUsd: limits.maxTotalExposureUsd * scale,
    maxDailyLossUsd: limits.maxDailyLossUsd * scale,
  };
}

/**
 * Evaluate every prerequisite for an order.
 *
 * @param ctx `{ deviceId, symbol, side, notionalUsd, intent, exchangeId,
 *               exposureUsd, realisedLossTodayUsd, modelBasis }`
 * @returns `{ allowed, checks, failures, limits }` — never throws, never partially applies
 */
export async function checkPrerequisites(ctx) {
  const checks = [];
  const {
    deviceId,
    symbol,
    side,
    notionalUsd,
    intent = "live",
    exchangeId,
    exposureUsd = 0,
    realisedLossTodayUsd = 0,
    modelBasis = "model",
  } = ctx;

  // 1. The kill switch first: nothing else matters while trading is halted.
  //    `breakerOverride` lets a per-chain executor supply its own breaker, so a
  //    halted Solana executor stops Solana without halting every other chain.
  //    It can only ever be *more* restrictive than the global one — an override
  //    can stop trading, never re-enable it.
  //    The shared state is re-read first, so a halt raised on one instance stops
  //    every other. If it cannot be read, live orders are refused.
  const safety = await syncSafety();
  // A sale only ever closes something the app bought, so a pause on new trades lets it through.
  const closing = side === "sell";
  const paused = closing ? safety.exitsHalted : safety.halted;
  add(
    checks,
    "kill_switch",
    safety.ok ? !paused : intent !== "live",
    paused ? safety.reason || "trading is halted" : "the kill switch is off",
  );
  const breaker = ctx.breakerOverride ?? getBreaker();
  const globalBreaker = getBreaker();
  add(
    checks,
    "circuit_breaker",
    closing || (breaker.canTrade() && globalBreaker.canTrade()),
    breaker.canTrade() ? (globalBreaker.canTrade() ? "trading is allowed" : globalBreaker.reason) : breaker.reason,
  );

  // 2. Sanity. A malformed order is a bug, and bugs must never reach an exchange.
  //    An on-chain coin is identified by its contract address, checked where it trades.
  const norm = ctx.venue === "dex" ? symbol : normaliseSymbol(symbol);
  add(checks, "valid_symbol", Boolean(norm), norm ? `${norm} recognised` : `"${symbol}" is not a tradable pair`);
  add(checks, "valid_side", side === "buy" || side === "sell", "side must be buy or sell");
  add(
    checks,
    "valid_amount",
    Number.isFinite(notionalUsd) && notionalUsd > 0,
    "order value must be a positive number",
  );

  const settings = (await getSettings(deviceId).catch(() => null)) ?? {};
  /**
   * Limits come from three places, narrowest last.
   *
   * `risk_limits` is the user's explicit per-device override. The slider-derived
   * values sit below it so a slider move takes effect immediately without
   * discarding limits the user set by hand.
   *
   * Note the key translation. `applyProfile` emits the *settings* shape
   * (`max_order_usd`, snake_case), while the gate's `DEFAULT_LIMITS` are
   * camelCase. Spreading one into the other silently produced no effect at all —
   * the slider appeared to do nothing and the gate fell back to its defaults.
   * This is the one place both shapes meet, so the translation is explicit here
   * rather than made a shared helper, because the two vocabularies are genuinely
   * different things: one is persisted user configuration, the other is a
   * resolved runtime limit set.
   */
  const limits = limitsFor(settings, intent, ctx.venue);

  if (intent === "live") {
    // 3. Mode. Paper is the default everywhere in this app and live is opt-in
    //    per device, so this can only fail closed.
    add(checks, "live_mode", settings.trading_mode === "live", "real money must be switched on under Trading rules");

    // 4. An account to trade with: the Beast wallet on-chain, an exchange otherwise.
    if (ctx.venue === "dex") {
      const wallet = walletFor(settings, ctx.chain);
      add(checks, "trading_wallet", Boolean(wallet), wallet ? "your Beast wallet is connected" : "set up your Beast wallet to trade on-chain coins");
      if (wallet && !closing) add(checks, "backup_email", settings.trading_wallet?.backup === true, "add a backup email to your Beast wallet first");
    } else {
      add(checks, "exchange_selected", Boolean(exchangeId), "choose which exchange to trade on");
      if (exchangeId) {
        const creds = await readCredentials(deviceId, exchangeId).catch(() => null);
        add(checks, "exchange_connected", Boolean(creds), creds ? `${exchangeId} is connected` : `connect ${exchangeId} under Account`);
      }
    }

    // 5. The model gate. A model that has not been promoted may *suggest* a
    //    trade but never place one. This is the rule that stops an unproven
    //    model being trusted because it sounded confident.
    if (modelBasis === "model") {
      add(
        checks,
        "model_promoted",
        canAutoTrade(),
        canAutoTrade()
          ? "the active model has been validated"
          : "the active model has not been validated yet, so it will not trade on its own",
      );
    }

    // 5a. A strategy trades real money only once its own record has earned it:
    //     tested on past prices, then profitable on live practice trades.
    if (modelBasis === "strategy") {
      const s = (await standings().catch(() => [])).find((x) => x.id === ctx.strategy);
      add(
        checks,
        "strategy_proven",
        s?.level === "proven",
        s?.level === "proven" ? `"${s.name}" has a proven record` : `"${s?.name ?? "this strategy"}" is still proving itself in practice${s?.missing?.length ? `; it needs ${s.missing.join(", ")}` : ""}`,
      );
    }

    // 5b. An outside signal source earns live execution the same way a model
    //     does: by a settled record. A stranger's channel with no history can
    //     drive paper trades, or a trade the user confirms, never an unattended one.
    if (modelBasis === "signal") {
      const src = ctx.source;
      const proven = Boolean(src) && src.settled_signals >= SOURCE_MIN_SETTLED && Number(src.total_pnl_pct) > 0;
      add(
        checks,
        "source_proven",
        proven,
        proven
          ? "this source has a profitable settled record"
          : `this source needs ${SOURCE_MIN_SETTLED} settled signals with a net profit before it can trade live on its own`,
      );
    }

  }

  // Caps apply to both kinds of money, so practice teaches what real money allows.
  // Selling what is held only lowers the risk.
  if (!closing) {
    // 6. Caps. Last, because these depend on the order's own numbers rather
    //    than on configuration.
    add(
      checks,
      "order_cap",
      notionalUsd <= limits.maxOrderUsd,
      `${fmt(notionalUsd)} for one trade, and your trading rules allow ${fmt(limits.maxOrderUsd)}`,
    );

    /**
     * The risk slider's confidence floor.
     *
     * The slider is a single control precisely so that position size and evidence
     * cannot be set incoherently — a bigger position demands a *higher* bar, not
     * a lower one. Enforced here rather than only in the planner so that no caller
     * can reach the venue with a size/conviction pairing the user never chose, and
     * so a refusal says which half of the trade was unacceptable.
     */
    const confidence = ctx.confidence;
    const floor = limits.minConfidence;
    if (Number.isFinite(confidence) && Number.isFinite(floor)) {
      add(
        checks,
        "risk_confidence_floor",
        confidence >= floor,
        confidence >= floor
          ? `confidence ${(confidence * 100).toFixed(0)}% clears your risk setting of ${(floor * 100).toFixed(0)}%`
          : `confidence ${(confidence * 100).toFixed(0)}% is below your risk setting of ${(floor * 100).toFixed(0)}% — move the risk slider down to accept it`,
      );
    }
    add(
      checks,
      "exposure_cap",
      exposureUsd + notionalUsd <= limits.maxTotalExposureUsd,
      `you would have ${fmt(exposureUsd + notionalUsd)} in open trades, and your trading rules allow ${fmt(limits.maxTotalExposureUsd)}`,
    );
    add(
      checks,
      "daily_loss_cap",
      -realisedLossTodayUsd < limits.maxDailyLossUsd,
      `you have lost ${fmt(-realisedLossTodayUsd)} today, and trading stops for the day at ${fmt(limits.maxDailyLossUsd)}`,
    );
    add(
      checks,
      "min_order",
      notionalUsd >= limits.minOrderUsd,
      `${fmt(notionalUsd)} for one trade, and the smallest is ${fmt(limits.minOrderUsd)}`,
    );
  }

  // Last, because these look at the person's accounts, and only an order that passed the rest needs that.
  if (intent === "live" && !closing && checks.every((c) => c.passed)) {
    checks.push(...(await moneyChecks(deviceId, { settings, notionalUsd, chain: ctx.venue === "dex" ? ctx.chain : "cex", byHand: modelBasis === "manual", pair: ctx.pair === true }, { fundsOf: ctx.fundsOf })));
  }

  const failures = checks.filter((c) => !c.passed);
  return { allowed: failures.length === 0, checks, failures, limits };
}

/** Readable summary of what is blocking an order. */
export function describeFailures(result) {
  return (result?.failures ?? []).map((f) => `${f.name}: ${f.detail}`).join("; ");
}

function fmt(n) {
  return `$${Number(n ?? 0).toFixed(2)}`;
}

/**
 * Can this device switch from paper to live at all?
 *
 * A separate question from "may this order proceed", and deliberately stricter.
 * Switching modes is a one-way, hard-to-undo decision that changes what happens
 * to the user's money, so it gets its own explicit checklist rather than riding
 * along on per-order checks that a user never sees.
 */
export async function liveReadiness(deviceId, { fundsOf = funds } = {}) {
  const settings = (await getSettings(deviceId).catch(() => null)) ?? {};
  const checks = [];

  const safety = await syncSafety();
  add(checks, "kill_switch", safety.ok && !safety.halted, safety.halted ? safety.reason : "trading is not paused");

  const breaker = getBreaker();
  add(checks, "breaker_closed", breaker.canTrade(), breaker.canTrade() ? "no safety stop is active" : breaker.reason);

  /**
   * The deployment kill switch, surfaced here.
   *
   * This was missing, and its absence produced a genuinely dishonest UI: a device
   * could be told "you are ready, go live", switch to live, confirm with a modal
   * saying everything checks out, and then have every single order silently park
   * as `queued_live` because `liveTradingEnabled()` was false in the server
   * process. The user would have confirmed real-money trading on the strength of a
   * readiness report that never checked the thing that decided it.
   *
   * Readiness must answer the question the user is actually asking — "if I switch
   * now, will trades go through?" — not a related one.
   */
  add(
    checks,
    "live_enabled",
    liveTradingEnabled(),
    liveTradingEnabled()
      ? "real-money trading is open in this app"
      : "real-money trading is not open in this app yet",
  );

  const approved = await isTester(deviceId).catch(() => false);
  add(checks, "approved", approved, approved ? "you are invited to use real money" : "real money is open to invited testers only for now");

  // The user has to have seen it work for them, on paper, before real money.
  const practice = await practiceRecord(deviceId).catch(() => null);
  add(
    checks,
    "practice_profitable",
    practice?.proven,
    practice?.proven
      ? `your practice trades made $${practice.profit_usd.toFixed(2)} over ${practice.trades} trades`
      : `your practice account still needs ${practice?.missing.join(", ") ?? "to be read; try again in a minute"}`,
  );

  const connected = [];
  for (const id of Object.keys(settings.exchanges ?? {})) {
    const c = await readCredentials(deviceId, id).catch(() => null);
    if (c) connected.push(id);
  }
  if (walletConnected(settings)) connected.push("your Beast wallet");
  add(
    checks,
    "account_connected",
    connected.length > 0,
    connected.length ? `connected: ${connected.join(", ")}` : "connect an exchange or set up a Beast wallet first",
  );

  if (walletConnected(settings)) {
    const backup = settings.trading_wallet.backup === true;
    add(checks, "backup_email", backup, backup ? "your Beast wallet has a backup email" : "add a backup email to your Beast wallet, so you can't lose it");
  }
  const total = connected.length ? (await fundsOf(deviceId, settings).catch(() => null))?.total_usd : 0;
  add(
    checks,
    "enough_money",
    total >= GUARD.startUsd,
    total >= GUARD.startUsd ? `you have $${total.toFixed(2)} to trade with` : total == null ? "your balance can't be read right now; try again in a minute" : `add at least $${GUARD.startUsd} to trade with ($${startUsd("ethereum")} if you use Ethereum)`,
  );

  add(
    checks,
    "limits_configured",
    // The risk slider is the only control the app offers for this, and it writes
    // `risk_level`. Requiring `risk_limits` alone made readiness unreachable.
    Boolean(settings.risk_limits) || Number.isFinite(settings.risk_level),
    "choose your risk limits below",
  );

  return {
    ready: checks.every((c) => c.passed),
    checks,
    failures: checks.filter((c) => !c.passed),
    note:
      "Switching to live means real orders with real money. The limits above still apply, and the " +
      "app can still halt itself automatically if losses or stale prices cross its thresholds.",
  };
}

/**
 * Switch a device between paper and live.
 *
 * Refuses to switch *to* live unless every readiness check passes. Switching back
 * to paper is always allowed — that is the safe direction, and a user must never
 * be locked out of reducing their own risk.
 */
export async function setTradingMode(deviceId, mode) {
  if (mode !== "paper" && mode !== "live") {
    return { ok: false, reason: "mode must be paper or live" };
  }
  if (mode === "paper") {
    return { ok: true, mode, note: "switched to paper trading — no real orders will be sent" };
  }
  const readiness = await liveReadiness(deviceId);
  if (!readiness.ready) {
    return {
      ok: false,
      reason: "not ready for live trading yet",
      readiness,
    };
  }
  return { ok: true, mode, readiness };
}