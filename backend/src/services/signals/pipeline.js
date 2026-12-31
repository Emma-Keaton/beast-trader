/**
 * Message received -> structured signal -> decision -> order.
 *
 * Each step that must happen once is settled by the database: a unique key
 * drops repeated messages, and a conditional update hands each signal to exactly
 * one executor.
 */
import crypto from "node:crypto";
import { config } from "../../config.js";
import { editSettings, findRows, getSettings, insertNew, insertRow, updateWhere } from "../../store.js";
import { marketSnapshot } from "../snapshot.js";
import { executeOrder, planOrder } from "../executor.js";
import { checkPrerequisites } from "../gate.js";
import { tradingPair } from "../exchange.js";
import { capabilities } from "../capabilities.js";
import { buildProposal } from "../assisted.js";
import { profileFor } from "../../ml/chains.js";
import { secondOpinion } from "../evidence.js";
import { catalogue, pastOf } from "./catalogue.js";
import { interpret } from "./interpret.js";

/** A call older than this describes a market that has moved on. */
export const MAX_AGE_MS = 10 * 60_000;
/** How far price may have moved past the entry zone before the trade is skipped. */
export const MAX_DRIFT = 0.02;

export const DEFAULT_PREFS = {
  auto_trade: false,
  min_confidence: 0.7,
  max_position_usd: 50,
  notify_signals: true,
  notify_whales: true,
  notify_trades: true,
  notify_daily: true,
  /** Finished trades, without a name on them, help train the shared AI. */
  share_results: true,
};

export const prefsOf = (settings) => ({ ...DEFAULT_PREFS, ...(settings?.signals ?? {}) });

/** Validate and store preferences. Returns `{ error }` or `{ prefs }`. */
export async function savePrefs(deviceId, input) {
  const next = {};
  for (const k of ["auto_trade", "notify_signals", "notify_whales", "notify_trades", "notify_daily", "share_results"]) {
    if (input?.[k] === undefined) continue;
    if (typeof input[k] !== "boolean") return { error: `${k} must be true or false` };
    next[k] = input[k];
  }
  for (const [k, lo, hi] of [["min_confidence", 0.5, 1], ["max_position_usd", 5, config.maxOrderUsd]]) {
    if (input?.[k] === undefined) continue;
    const n = Number(input[k]);
    if (!Number.isFinite(n) || n < lo || n > hi) return { error: `${k} must be between ${lo} and ${hi}` };
    next[k] = n;
  }
  return { prefs: prefsOf(await editSettings(deviceId, (s) => ({ ...s, signals: { ...prefsOf(s), ...next } }))) };
}

/**
 * How far to trust a source, 0 to 1. Starts at 0.5 and moves with results,
 * weighted as if ten neutral outcomes had already happened so that two lucky
 * calls do not make a source look proven.
 */
export function sourceTrust(source, past = null) {
  if (!source) return 0.5;
  // A source whose last year lost money has to earn trust here before its tips are bought.
  if (past?.verdict === "loses" && !(source.settled_signals >= 10 && Number(source.total_pnl_pct) > 0)) return 0.3;
  const trust = (source.winning_signals + 5) / (source.settled_signals + 10);
  return Number((Number(source.total_pnl_pct) < 0 ? Math.min(trust, 0.45) : trust).toFixed(3));
}

/**
 * @param msg `{ deviceId, text, sourceType, source?, dedupeKey?, postedAt?, autoExecute? }`
 * @returns `{ duplicate }` or `{ signal, order?, proposal?, reason? }`
 */
export async function ingest(msg, deps = {}) {
  const started = performance.now();
  const { deviceId, text, sourceType, source = null, autoExecute = true } = msg;
  const postedAt = new Date(msg.postedAt ?? Date.now()).toISOString();
  const dedupeKey =
    msg.dedupeKey ?? crypto.createHash("sha256").update(`${postedAt.slice(0, 15)}|${text}`).digest("hex").slice(0, 32);

  const [raw] = await insertNew(
    "raw_signals",
    [{ device_id: deviceId, source_id: source?.id ?? null, source_type: sourceType, dedupe_key: dedupeKey, raw_text: String(text).slice(0, 4000), posted_at: postedAt }],
    ["device_id", "dedupe_key"],
  );
  if (!raw) return { duplicate: true };

  const [structured, settings] = await Promise.all([(deps.interpret ?? interpret)(text), getSettings(deviceId)]);
  const prefs = prefsOf(settings);
  const actionable = structured.kind === "trade" && structured.symbol && structured.side;
  // How clear the message is, how good its sender has been, and whether the big
  // money agrees. The last can move confidence by a tenth either way.
  const past = source ? pastOf(await catalogue(), source.source_type, source.source_ref) : null;
  const opinion = actionable ? await (deps.opinion ?? opinionInTime)(structured) : null;
  if (opinion) structured.opinion = opinion;
  const base = 0.5 * structured.clarity + 0.5 * sourceTrust(source, past);
  const confidence = Number(Math.max(0, Math.min(1, base + 0.1 * (opinion?.score ?? 0))).toFixed(3));

  const signal = await insertRow("ai_signals", {
    device_id: deviceId,
    raw_signal_id: raw.id,
    source_id: source?.id ?? null,
    source_type: sourceType,
    kind: structured.kind,
    symbol: structured.symbol,
    side: structured.side,
    confidence: actionable || structured.kind === "whale" ? confidence : 0,
    structured,
    parser: structured.parser,
    status: actionable ? "new" : "ignored",
    status_reason: actionable ? null : structured.kind === "trade" ? `could not read: ${structured.missing.join(", ")}` : "not a trade",
    latency_ms: Math.round(performance.now() - started),
    posted_at: postedAt,
    judged: false,
  });

  // A rule set for this source comes before the general one.
  if (!actionable || !autoExecute || !(source?.auto_trade ?? prefs.auto_trade)) return { signal };
  if (confidence < prefs.min_confidence) return { signal, reason: "below your confidence setting" };
  if (opinion?.against) {
    const reason = `skipped: ${opinion.against}`;
    await updateWhere("ai_signals", { id: signal.id }, { status_reason: reason });
    return { signal: { ...signal, status_reason: reason }, reason };
  }
  const result = await executeSignal(deviceId, signal, { settings, source, ...deps });
  const latency = Math.round(performance.now() - started);
  await updateWhere("ai_signals", { id: signal.id }, { latency_ms: latency });
  return { ...result, signal: { ...result.signal, latency_ms: latency } };
}

/** A second opinion is worth a moment, never a missed trade. */
const OPINION_MS = 1500;
const opinionInTime = (s) =>
  Promise.race([secondOpinion({ symbol: s.symbol, side: s.side, address: s.address ?? null, entry: s.entry[0] ?? null, stop: s.stop_loss, target: s.take_profits[0] ?? null }), new Promise((r) => setTimeout(() => r(null), OPINION_MS))]);

/** Is the market still where the signal said it was? */
export function stillValid(s, price) {
  if (!(price > 0)) return "no live price for this coin";
  if (s.entry.length) {
    const [lo, hi] = [s.entry[0], s.entry.at(-1)];
    if (price < lo * (1 - MAX_DRIFT) || price > hi * (1 + MAX_DRIFT)) return `price ${price} has left the entry zone`;
  }
  const up = s.side === "buy";
  if (s.stop_loss !== null && (up ? price <= s.stop_loss : price >= s.stop_loss)) return "price is already past the stop loss";
  if (s.take_profits.length && (up ? price >= s.take_profits[0] : price <= s.take_profits[0])) return "price already reached the first target";
  return null;
}

/**
 * Turn one stored signal into an order or a proposal, exactly once.
 *
 * `confirmed` means the user pressed the button on this specific signal.
 */
export async function executeSignal(deviceId, signal, opts = {}) {
  const { confirmed = false, snapshotFn = marketSnapshot } = opts;
  // The claim. Whoever changes "new" to "executing" owns it; everyone else gets nothing.
  const [claimed] = await updateWhere("ai_signals", { id: signal.id, device_id: deviceId, status: "new" }, { status: "executing" });
  if (!claimed) return { signal, reason: "this signal has already been handled" };

  const finish = async (status, reason, extra = {}) => {
    const patch = { status, status_reason: reason, ...(extra.order ? { order_id: extra.order.id } : {}) };
    await updateWhere("ai_signals", { id: signal.id }, patch);
    return { signal: { ...claimed, ...patch }, reason, ...extra };
  };

  try {
    const s = claimed.structured;
    if (Date.now() - Date.parse(claimed.posted_at ?? claimed.created_at) > MAX_AGE_MS) return finish("blocked", "the signal is too old");

    const [settings, snapshot, source] = await Promise.all([
      opts.settings ?? getSettings(deviceId),
      snapshotFn({ symbol: s.symbol, chain: s.chain ?? undefined, address: s.address ?? undefined }),
      opts.source ?? (claimed.source_id ? findRows("signal_sources", { id: claimed.source_id }, { limit: 1 }).then((r) => r[0] ?? null) : null),
    ]);
    // The ticker matched something, but the message named a specific contract.
    if (s.address && snapshot && String(snapshot.address).toLowerCase() !== s.address.toLowerCase()) {
      return finish("blocked", "the coin found does not match the contract address in the signal");
    }
    const invalid = stillValid(s, Number(snapshot?.price_usd));
    if (invalid) return finish("blocked", invalid);
    if (snapshot.source === "dexscreener") {
      const floor = profileFor(snapshot.chain).minLiquidityUsd;
      if (!(Number(snapshot.liquidity_usd) >= floor)) return finish("blocked", `less than $${floor.toLocaleString("en-US")} of liquidity`);
    }

    const prefs = prefsOf(settings);
    const mode = settings?.trading_mode === "live" ? "live" : "paper";
    const plan = planOrder(
      snapshot,
      {
        signal: s.side === "buy" ? "LONG" : "SHORT",
        confidence: Number(claimed.confidence),
        stop_price: s.stop_loss ?? undefined,
        target_price: s.take_profits[0] ?? null,
        reason: `${claimed.source_type} signal`,
        model: "signal",
        basis: "signal",
      },
      { ...settings, trading_mode: mode, max_order_usd: Math.min(Number(source?.max_position_usd) || prefs.max_position_usd, settings?.max_order_usd ?? Infinity) },
    );
    if (!plan) return finish("blocked", "the order would be too small");
    Object.assign(plan, { signal_id: claimed.id, source_id: claimed.source_id ?? null });

    if (mode === "live" && capabilities(settings).isAssisted && !confirmed) {
      const proposal = buildProposal(
        { ...plan, device_id: deviceId, amount: plan.qty },
        { confidence: plan.confidence, model: "signal" },
      );
      await insertRow("proposals", proposal);
      return finish("proposed", "waiting for your confirmation", { proposal });
    }

    if (mode === "paper") {
      const gate = await checkPrerequisites({
        deviceId,
        symbol: tradingPair(plan.symbol),
        side: s.side,
        notionalUsd: plan.notional_usd,
        intent: "paper",
        modelBasis: "signal",
      });
      if (!gate.allowed) return finish("blocked", gate.failures.map((f) => f.detail).join("; "));
    }
    // In live mode executeOrder runs the full gate itself.
    const order = await executeOrder(deviceId, plan, { confirmedByUser: confirmed, source });
    const placed = /^(filled|submitted|settled|closing)/.test(order.status);
    return finish(placed ? "executed" : "blocked", placed ? null : order.note, { order });
  } catch (err) {
    console.error("[signals] execution failed:", err.message);
    return finish("blocked", "something went wrong before the order was placed");
  }
}
