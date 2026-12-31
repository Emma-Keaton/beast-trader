import { config } from "../config.js";
import { canAutoTrade } from "../ml/registry.js";
import { sizePosition } from "../ml/sizing.js";
import { checkPrerequisites, describeFailures } from "./gate.js";
import { placeOrder, tradingPair } from "./exchange.js";
import { capabilities } from "./capabilities.js";
import { chainBreaker } from "../ml/chains.js";
import { persistBreakers } from "./safety.js";
import { resolveHorizonMs } from "../ml/paper.js";
import { findRows, getSettings, insertRow, listCollection, updateRow } from "../store.js";

/**
 * Deployment-level switch for real-money execution.
 *
 * Deliberately read from the environment on every call rather than captured once
 * at import, so flipping it does not require a restart to take effect — the
 * person who turns it on should not have to redeploy to believe it worked, and
 * the person who turns it off should not have to wait for a rolling restart to
 * be believed.
 *
 * Absent or anything other than the exact string "true" means off. A typo like
 * "1" or "yes" fails closed, which is the correct direction for a flag whose
 * absence permits money to move.
 */
export function liveTradingEnabled() {
  return String(process.env.LIVE_TRADING_ENABLED ?? "").trim().toLowerCase() === "true";
}

/**
 * Execution planner + order executor.
 *
 * Paper mode (default): orders are simulated fills booked at market price —
 * the full loop research -> prediction -> plan -> execute -> log runs with
 * zero capital at risk.
 *
 * Live mode hooks (documented, not auto-called until keys + wallet signing
 * are configured per device):
 *   - CEX  : Binance/COINBASE signed REST call using the device's encrypted
 *            api_key/secret from device_settings (store.decryptSecret).
 *   - DEX  : Solana via Jupiter /swap + wallet signature (client-side),
 *            EVM via WalletConnect sessions.
 */

// How long a filled paper order is held before it is marked to market.
//
// Sourced from the shared horizon registry rather than repeated here, because two
// independent copies of "how long is a bar worth" is precisely the bug that made
// this 3 hours when a bar is a day. `ORDER_HORIZON_MS` remains exported as the
// entry-horizon default for callers that do not know their basis.
export const ORDER_HORIZON_MS = resolveHorizonMs("model");
/**
 * What this device already has at risk, from its own ledger.
 *
 * The gate always accepted these numbers, but nothing supplied them, so the
 * exposure and daily-loss caps compared against zero and could never trip.
 */
export async function liveRisk(deviceId, now = Date.now()) {
  const orders = await findRows("orders", { device_id: deviceId, mode: "live" }, { limit: 500 });
  const today = new Date(now).toISOString().slice(0, 10);
  let exposureUsd = 0;
  let pnlToday = 0;
  for (const o of orders) {
    if (["filled_live", "submitted_live", "submitting"].includes(o.status)) exposureUsd += Number(o.notional_usd) || 0;
    if (o.status === "settled" && String(o.settled_at).startsWith(today)) pnlToday += Number(o.pnl_usd) || 0;
  }
  return { exposureUsd, realisedLossTodayUsd: Math.min(0, pnlToday) };
}

export function planOrder(snapshot, prediction, risk) {
  if (!snapshot.price_usd || prediction.signal === "HOLD") return null;
  const cap = risk?.max_order_usd ?? config.maxOrderUsd;
  const budget = Math.min(cap, config.maxOrderUsd);
  const side = prediction.signal === "LONG" ? "BUY" : "SELL";

  // Continuous sizing: a 70%-confident call gets more size than a 56% one.
  // Falling back to the full budget when no probability is available keeps
  // manual trades working, where confidence is supplied by the user.
  let notional = budget;
  if (Number.isFinite(prediction.probability)) {
    const sized = sizePosition(prediction.probability, {
      maxNotional: budget,
      turbulence: prediction.turbulence ?? 0,
      threshold: risk?.turbulence_threshold ?? 3,
    });
    notional = sized.notional;
    // Parentheses matter: `a < b ?? c` parses as `(a < b) ?? c`, which is
    // always truthy and would reject every order.
    if (notional < (risk?.min_order_usd ?? 5)) return null; // too small to be worth the fee
  }

  const qty = Number((notional / snapshot.price_usd).toFixed(8));
  if (!qty || qty <= 0) return null;
  // Prefer the model's own protective stop; fall back to a flat 5% if the
  // prediction tier didn't produce one.
  const stop = Number(
    (prediction.stop_price ?? snapshot.price_usd * (prediction.signal === "LONG" ? 0.95 : 1.05)).toFixed(8),
  );
  return {
    symbol: snapshot.symbol,
    chain: snapshot.chain || "coingecko",
    venue: snapshot.source === "dexscreener" ? "dex" : "cex",
    side,
    qty,
    notional_usd: notional,
    limit_price: snapshot.price_usd,
    stop_loss: stop,
    take_profit: prediction.target_price ?? null,
    confidence: prediction.confidence,
    rationale: prediction.reason ?? prediction.rationale ?? "",
    model: prediction.model ?? "unknown",
    model_basis: prediction.basis ?? "model",
    exchange_id: risk?.exchange_id ?? null,
    // Carried onto the order so an executed trade is trainable later. The
    // vector is captured at decision time, before the outcome is known, which
    // is the only version of it worth learning from.
    probability: Number.isFinite(prediction.probability) ? prediction.probability : null,
    features: Array.isArray(prediction.features) ? prediction.features : null,
    mode: risk?.trading_mode || config.tradingMode,
  };
}

/**
 * Execute a planned order.
 *
 * Paper (the default) books a simulated fill at market and marks it to market
 * after the horizon.
 *
 * Live dispatches to `exchange.placeOrder()`, which already speaks signed
 * Binance/Coinbase and validates symbol, amount, price and step size. This
 * function did not previously call it — live orders were parked as
 * `queued_live` with a note that connectors were pending. They were not; the
 * connector layer in `exchange.js` existed the whole time and was simply never
 * called. That gap is closed here, behind the guards below.
 *
 * Refuses rather than degrades, in this order:
 *  1. `plan.mode` must be live at all.
 *  2. The trade gate must have passed — this function is not the gate, and
 *     callers are expected to have run `checkPrerequisites()`. Auto-exec does.
 *  3. `LIVE_TRADING_ENABLED` must be set in the environment. A second, deliberate
 *     switch *in the server process*, separate from the per-device mode. The
 *     device mode says "this user consented"; this says "this deployment is
 *     allowed to move money at all". A compromised or misconfigured client
 *     cannot enable it, and a local demo of the app cannot reach a real account.
 *  4. **The network is chosen by config, not by a code edit.** `NETWORK=mainnet`
 *     is the default as requested; `NETWORK=testnet` moves the same connector to
 *     a venue sandbox without touching code. This replaced a hardcoded
 *     testnet-first default. It is deliberately the *weakest* of the four locks:
 *     an env var can be changed by anyone with deployment access, so it must not
 *     be the thing standing between a mistake and real money — the other three
 *     still do.
 */
export async function executeOrder(deviceId, plan, opts = {}) {
  if (!plan) return null;

  if (plan.mode === "live") {
    // Gate 3: deployment-level kill switch.
    if (!liveTradingEnabled()) {
      return insertRow("orders", {
        device_id: deviceId,
        ...plan,
        status: "queued_live",
        note: "live execution disabled — set LIVE_TRADING_ENABLED=true on the server to allow real orders",
      });
    }
    const refuse = (note) => insertRow("orders", { device_id: deviceId, ...plan, status: "blocked", note });

    // A DEX token shares its ticker with unrelated coins on exchanges. Sending it
    // to one would buy the wrong asset, so it only ever trades by wallet signature.
    if (plan.venue === "dex") return refuse("on-chain tokens trade through a wallet signature, not an exchange key");

    const settings = (await getSettings(deviceId)) ?? {};
    if (!capabilities(settings).canSignServerSide && !opts.confirmedByUser) {
      return refuse("this account confirms each trade, and nobody confirmed this one");
    }
    const exchangeId = plan.exchange_id ?? settings.exchange_id ?? config.exchangeId;

    // Gate 2: the single chokepoint every order must pass.
    const gate = await checkPrerequisites({
      deviceId,
      symbol: tradingPair(plan.symbol),
      side: plan.side === "BUY" ? "buy" : "sell",
      notionalUsd: plan.notional_usd ?? 0,
      intent: "live",
      exchangeId,
      modelBasis: opts.confirmedByUser ? "manual" : plan.model_basis,
      confidence: opts.confirmedByUser ? undefined : plan.confidence,
      source: opts.source,
      ...(await liveRisk(deviceId)),
    });
    // Booked, not dropped: an order the user can see and understand is far
    // more useful than a silent no-op when something blocks trading.
    if (!gate.allowed) return refuse(`trade gate refused: ${describeFailures(gate)}`);

    // Gate 4: which network. An explicit option wins; otherwise follow config.
    const testnet = opts.testnet !== undefined ? Boolean(opts.testnet) : config.network !== "mainnet";

    // Recorded before it is sent. If the process dies mid-request there is a row
    // to reconcile, rather than a real position nobody knows about.
    const row = await insertRow("orders", {
      device_id: deviceId,
      ...plan,
      exchange_id: exchangeId,
      status: "submitting",
      testnet,
    });
    const result = await placeOrder(
      deviceId,
      exchangeId,
      {
        symbol: plan.symbol,
        side: plan.side,
        amount: plan.qty ?? plan.amount,
        price: plan.limit_price,
        clientOrderId: String(row.id).replace(/-/g, ""),
      },
      {
        allowLive: true,
        breakerCanTrade: gate.checks.find((c) => c.name === "circuit_breaker")?.passed ?? false,
        allowMarket: Boolean(opts.allowMarket),
        testnet,
      },
    );
    const where = testnet ? "testnet" : "MAINNET";
    const filled = result.status === "filled";
    const patch = {
      status: filled
        ? "filled_live"
        : result.status === "unfilled"
          ? "unfilled_live"
          : result.status === "submitted" || result.status === "unknown"
            ? "submitted_live"
            : "live_failed",
      venue_order_id: result.exchangeOrderId ?? null,
      note: filled
        ? `filled on ${where}`
        : result.status === "unfilled"
          ? `no fill within the price limit on ${where}`
          : result.ok
            ? `sent to ${where}; fill not confirmed yet, check the exchange`
            : result.status === "unknown"
              ? `the exchange did not answer; check it before retrying (${result.reason})`
              : `exchange refused: ${result.reason ?? "unknown error"}`,
    };
    if (filled) {
      // A partial fill is a smaller position than planned; book the real one.
      patch.qty = result.filled;
      patch.filled_price = result.price;
      patch.notional_usd = Number((result.filled * result.price).toFixed(2));
      patch.filled_at = new Date().toISOString();
      patch.due_at = new Date(Date.now() + resolveHorizonMs(plan.model_basis)).toISOString();
    }
    await updateRow("orders", row.id, patch);
    return { ...row, ...patch };
  }

  const fillPrice = plan.limit_price;
  // When this position is marked to market. Without it the order is a display
  // row forever — no outcome, so nothing to train on, and no realised P&L.
  const dueAt = new Date(Date.now() + (plan.horizon_ms ?? ORDER_HORIZON_MS)).toISOString();
  return insertRow("orders", {
    device_id: deviceId,
    ...plan,
    status: "filled_paper",
    filled_price: fillPrice,
    filled_at: new Date().toISOString(),
    pnl_usd: 0,
    due_at: dueAt,
  });
}

/**
 * Mark filled orders to market and record their outcome.
 *
 * Paper calls have their own ledger (`paper.js`), which is what the retrainer
 * has always learned from. That leaves executed orders as a display log with no
 * outcome at all — so the trades the app actually placed, at the sizes and
 * prices it actually used, never reached training.
 *
 * Settling them closes that gap: an order becomes a labelled example with a
 * real fill and real fees, which is strictly better evidence than a synthetic
 * call at the same moment.
 *
 * Only paper-filled orders are settled. `queued_live` rows are parked pending
 * connectors and must never be marked, or the ledger would invent trades that
 * were never sent.
 *
 * @param pricesFn `(symbol) => number|null` — usually the live quote
 * @returns the number of orders settled this run
 */
export async function settleOrders(deviceId, pricesFn) {
  const orders = await listCollection("orders", deviceId, "created_at.desc");
  const now = Date.now();
  let settled = 0;

  for (const o of orders) {
    // Parked live orders have no fill and no position; there is nothing to mark.
    if (!String(o.status ?? "").startsWith("filled_")) continue;
    if (o.settled_at) continue;
    if (!o.due_at || new Date(o.due_at).getTime() > now) continue;
    const entry = Number(o.filled_price ?? o.limit_price);
    if (!Number.isFinite(entry) || entry <= 0) continue;

    const exit = await pricesFn(o.symbol);
    if (!exit) continue;

    const dir = o.side === "BUY" ? 1 : -1;
    // Same 0.1% taker fee a real venue charges, so a settled order and a settled
    // paper call are measured on identical terms and can share a training set.
    const net = dir * (exit / entry - 1) - 0.002;
    const pnlUsd = Number.isFinite(o.notional_usd) ? o.notional_usd * net : 0;

    try {
      await updateRow("orders", o.id, {
        status: "settled",
        exit_price: exit,
        pnl_pct: Number(net.toFixed(6)),
        pnl_usd: Number(pnlUsd.toFixed(6)),
        settled_at: new Date().toISOString(),
      });
      settled++;
      // The chain breakers were checked on every order but never told about one.
      chainBreaker(o.venue === "dex" ? o.chain : "cex").recordTrade(net);
      if (o.source_id) await creditSource(o.source_id, net);
    } catch (err) {
      // One failed write must not abort the sweep; retried on the next tick.
      console.warn("[executor] settle persist failed:", err.message);
    }
  }
  if (settled) await persistBreakers().catch((err) => console.warn("[executor] breaker state not saved:", err.message));
  return settled;
}

/** Add one settled result to a signal source's track record. */
async function creditSource(sourceId, net) {
  const [src] = await findRows("signal_sources", { id: sourceId }, { limit: 1 });
  if (!src) return;
  await updateRow("signal_sources", sourceId, {
    settled_signals: src.settled_signals + 1,
    winning_signals: src.winning_signals + (net > 0 ? 1 : 0),
    total_pnl_pct: Number((Number(src.total_pnl_pct) + net).toFixed(6)),
  });
}

/**
 * Auto-trade on the user's own watchlist: confident signal + autopilot on.
 *
 * This previously called `executeOrder` directly. It checked model promotion
 * and a confidence threshold, but **not** the circuit breaker, the per-order
 * cap, exposure, or the daily loss limit — so the poller's path around the gate
 * was the weakest link in the whole safety chain, and a poller running
 * unattended is exactly the case where that matters.
 *
 * It now routes through `checkPrerequisites` like every other order path. The
 * extra checks are cheap, and a watchlist trade gets no special exemption from
 * the limits that a manual trade has to respect.
 */
export async function maybeAutoTrade(deviceId, snapshot, prediction, settings) {
  // A model that has not passed its promotion gate never places a trade on its
  // own, however confident it sounds. This remains the first and most important
  // rule, and it is now also enforced inside the gate below.
  if (prediction.basis === "model" && !canAutoTrade()) return null;

  const min = settings?.auto_trade_min_confidence ?? config.autoTradeMinConfidence;
  if (!settings?.autopilot || prediction.confidence < min) return null;
  const recent = await listCollection("orders", deviceId, "created_at.desc");
  const since = Date.now() - 6 * 3600_000;
  if (recent.some((o) => o.symbol === snapshot.symbol && new Date(o.created_at) > since)) return null; // 1 order / symbol / 6h

  const plan = planOrder(snapshot, prediction, settings);
  if (!plan) return null;

  const mode = settings?.trading_mode === "live" ? "live" : "paper";
  // Confirm-each-trade accounts get proposals from the sweep, not orders here.
  if (mode === "live" && !capabilities(settings).canSignServerSide) return null;
  const gate = await checkPrerequisites({
    deviceId,
    symbol: tradingPair(plan.symbol),
    side: plan.side === "BUY" ? "buy" : "sell",
    notionalUsd: plan.notional_usd,
    intent: mode,
    exchangeId: settings?.exchange_id ?? config.exchangeId,
    modelBasis: prediction.basis,
  });
  if (!gate.allowed) {
    // Logged, not silent: a watchlist that stops trading should say why.
    console.warn(`[executor] auto-trade blocked for ${plan.symbol}: ${gate.failures.map((f) => f.name).join(", ")}`);
    return null;
  }

  return executeOrder(deviceId, plan);
}
