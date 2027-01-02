import { config } from "../config.js";
import { alertSettled } from "./tradealerts.js";
import { sizePosition } from "../ml/sizing.js";
import { checkPrerequisites } from "./gate.js";
import { placeOrder, tradingPair } from "./exchange.js";
import { capabilities } from "./capabilities.js";
import { chainBreaker } from "../ml/chains.js";
import { PRACTICE, practiceCap, practiceCash } from "./practiceAccount.js";
import { coinIssue, executeOnchain, sameCoin } from "./onchain/trade.js";
import { checkToken } from "./onchain/tokencheck.js";
import { costOf } from "../ml/lab/record.js";
import { resolveHorizonMs } from "../ml/paper.js";
import { everyRow, findRows, getSettings, insertRow, listCollection, updateRow, updateWhere } from "../store.js";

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

/** Real-money arbitrage has a flag of its own, and needs the one above as well. */
export const liveArbitrageEnabled = () => liveTradingEnabled() && String(process.env.LIVE_ARBITRAGE_ENABLED ?? "").trim().toLowerCase() === "true";

/**
 * Execution planner + order executor.
 *
 * Paper mode (default): orders are simulated fills booked at market price —
 * the full loop research -> prediction -> plan -> execute -> log runs with
 * zero capital at risk.
 *
 * Live mode, once a device has passed the readiness checks:
 *   - CEX  : signed REST call using the device's encrypted exchange key.
 *   - DEX  : a swap from the user's trading wallet (`onchain/trade.js`).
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
export const liveRisk = (deviceId, now = Date.now()) => riskOf(deviceId, "live", now);

export async function riskOf(deviceId, mode, now = Date.now()) {
  // Asked for by status, so a long list of refused orders can never hide an open one.
  const of = (status, opts) => everyRow("orders", { device_id: deviceId, mode, status }, opts);
  let today = `${new Date(now).toISOString().slice(0, 10)}T00:00:00`;
  if (mode === "paper") {
    // Starting practice again also starts the day's losses again.
    const since = (await getSettings(deviceId))?.practice?.since;
    if (since > today) today = since;
  }
  const [open, done] = await Promise.all([
    Promise.all((mode === "live" ? ["filled_live", "submitted_live", "submitting", "closing"] : ["filled_paper"]).map((s) => of(s))),
    of("settled", { since: ["settled_at", today] }),
  ]);
  const total = (rows, field) => rows.reduce((t, o) => t + (Number(o[field]) || 0), 0);
  const [exposureUsd, pnlToday] = [total(open.flat(), "notional_usd"), total(done, "pnl_usd")];
  return { exposureUsd, realisedLossTodayUsd: Math.min(0, pnlToday) };
}

export function planOrder(snapshot, prediction, risk) {
  if (!snapshot.price_usd || prediction.signal === "HOLD") return null;
  const cap = risk?.max_order_usd ?? config.maxOrderUsd;
  const budget = (risk?.trading_mode || config.tradingMode) === "live"
    ? Math.min(cap, config.maxOrderUsd)
    : practiceCap(cap, risk, snapshot.source === "dexscreener");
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
    // Which coin exactly. Any number of tokens can share a ticker.
    token_mint: snapshot.source === "dexscreener" ? (snapshot.address ?? null) : null,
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
 * Practice and real money follow the same steps: confirmation, the trade gate
 * with its limits, the coin's safety check, and selling only what is held. The
 * difference is the last one. Practice books a pretend fill at the real price.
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
const NOT_CONFIRMED = "this account confirms each trade, and nobody confirmed this one";
const NONE_HELD = "the app only sells coins it bought for you, and it holds none of this one";

export async function executeOrder(deviceId, plan, opts = {}) {
  if (!plan) return null;

  if (plan.mode === "live") {
    if (plan.venue === "arb") return insertRow("orders", { device_id: deviceId, ...plan, status: "blocked", note: "arbitrage needs two orders at once, so it can't be placed as a single one" });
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

    const settings = (await getSettings(deviceId)) ?? {};
    if (!capabilities(settings).isAutonomous && !opts.confirmedByUser) {
      return refuse(NOT_CONFIRMED);
    }
    const exchangeId = plan.exchange_id ?? settings.exchange_id ?? config.exchangeId;

    // A DEX token shares its ticker with unrelated coins on exchanges, so it only
    // ever trades by contract address, from the trading wallet.
    const onchain = plan.venue === "dex";
    // Selling what is held lowers the risk, so the exposure limits do not apply.
    const risk = plan.side === "SELL" ? {} : await liveRisk(deviceId);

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
      strategy: plan.strategy,
      venue: plan.venue,
      chain: plan.chain,
      breakerOverride: chainBreaker(onchain ? plan.chain : "cex"),
      ...risk,
    });
    // Booked, not dropped: an order the user can see and understand is far
    // more useful than a silent no-op when something blocks trading.
    if (!gate.allowed) return refuse(gate.failures.map((f) => f.detail).join("; "));

    if (onchain) return executeOnchain(deviceId, plan, { settings, confirmed: Boolean(opts.confirmedByUser), refuse });

    // Only coins the app bought are its to sell. The rest belong to the user.
    if (plan.side === "SELL") {
      const { closeOnExchange, heldOnExchange } = await import("./exchangePositions.js");
      let last = null;
      for (const o of await heldOnExchange(deviceId, plan.symbol)) last = (await closeOnExchange(o, plan.limit_price, opts.confirmedByUser ? "you chose to sell" : "a signal said to sell")) ?? last;
      return last ?? refuse(NONE_HELD);
    }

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
      // A trade the user placed by hand is theirs to end; stops still apply.
      patch.due_at = plan.model_basis === "manual" ? null : (plan.due_at ?? new Date(Date.now() + resolveHorizonMs(plan.model_basis)).toISOString());
    }
    await updateRow("orders", row.id, patch);
    return { ...row, ...patch };
  }

  const refuse = (note) => insertRow("orders", { device_id: deviceId, ...plan, status: "blocked", note });
  const settings = (await getSettings(deviceId)) ?? {};
  if (capabilities({ ...settings, trading_mode: "paper" }).asksFirst && !opts.confirmedByUser) return refuse(NOT_CONFIRMED);
  const onchain = plan.venue === "dex";
  const selling = plan.side === "SELL";
  const held = selling || onchain ? (await everyRow("orders", { device_id: deviceId, mode: "paper", side: "BUY", status: "filled_paper" })).filter((o) => o.venue === plan.venue && (onchain ? sameCoin(o, plan) : o.symbol === plan.symbol)) : [];

  if (selling) {
    let sold = null;
    for (const o of held) {
      if (await settleOrder(o, plan.limit_price, { why: opts.confirmedByUser ? "you chose to sell" : "a signal said to sell", cost: costOf(o.venue) })) sold = o.id;
    }
    return sold ? (await findRows("orders", { id: sold }, { limit: 1 }))[0] : refuse(NONE_HELD);
  }

  // Practice money runs out like real money does.
  const cash = await practiceCash(deviceId);
  if (cash < PRACTICE.minTrade) return refuse("all your practice money is in open trades");
  if (plan.notional_usd > cash) {
    const notional = Math.floor(cash * 100) / 100;
    plan = { ...plan, notional_usd: notional, qty: Number((notional / plan.limit_price).toFixed(8)) };
  }

  const gate = await checkPrerequisites({
    deviceId,
    symbol: tradingPair(plan.symbol) ?? plan.symbol,
    side: "buy",
    notionalUsd: plan.notional_usd ?? 0,
    intent: "paper",
    modelBasis: plan.model_basis,
    confidence: opts.confirmedByUser ? undefined : plan.confidence,
    venue: plan.venue,
    chain: plan.chain,
    breakerOverride: chainBreaker(onchain ? plan.chain : "cex"),
    ...(await riskOf(deviceId, "paper")),
  });
  if (!gate.allowed) return refuse(gate.failures.map((f) => f.detail).join("; "));

  if (onchain) {
    const issue = coinIssue(plan);
    if (issue) return refuse(issue);
    if (held.length && !opts.confirmedByUser) return refuse("you already hold this coin");
    const risks = await (opts.checkToken ?? checkToken)(plan.chain, plan.token_mint);
    if (risks.length) return refuse(`the token safety check failed: ${risks.join("; ")}`);
  }
  return insertRow("orders", {
    device_id: deviceId,
    ...plan,
    status: "filled_paper",
    filled_price: plan.limit_price,
    filled_at: new Date().toISOString(),
    pnl_usd: 0,
    // A trade the user placed by hand is theirs to end; stops still apply.
    due_at: plan.model_basis === "manual" ? null : (plan.due_at ?? new Date(Date.now() + resolveHorizonMs(plan.model_basis)).toISOString()),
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
    // Followed by its own value, never by the coin's price.
    if (o.venue === "arb") continue;
    // A real position ends with a real sale: `managePositions` on-chain and
    // `manageExchangePositions` on an exchange.
    if (o.mode === "live") continue;
    if (!o.due_at || new Date(o.due_at).getTime() > now) continue;
    const entry = Number(o.filled_price ?? o.limit_price);
    if (!Number.isFinite(entry) || entry <= 0) continue;

    const exit = await pricesFn(o.symbol);
    if (!exit) continue;

    try {
      if (await settleOrder(o, exit)) settled++;
    } catch (err) {
      // One failed write must not abort the sweep; retried on the next tick.
      console.warn("[executor] settle persist failed:", err.message);
    }
  }
  return settled;
}

/**
 * Close one practice trade at a price. The status change is the claim, so two
 * jobs reaching the same trade record it once.
 * @returns whether this call was the one that closed it
 */
export async function settleOrder(o, exit, { why = null, cost = 0.002, quiet = false } = {}) {
  const dir = o.side === "BUY" ? 1 : -1;
  const net = dir * (exit / Number(o.filled_price ?? o.limit_price) - 1) - cost;
  const result = {
    status: "settled",
    exit_price: exit,
    pnl_pct: Number(net.toFixed(6)),
    pnl_usd: Number(((Number(o.notional_usd) || 0) * net).toFixed(6)),
    settled_at: new Date().toISOString(),
    ...(why ? { note: `closed: ${why}` } : {}),
  };
  const [mine] = await updateWhere("orders", { id: o.id, status: o.status }, result);
  if (!mine) return false;
  // The safety stop is not told: it is shared by everyone, and one person's
  // practice losses must never halt another person's live trading.
  if (o.source_id) await creditSource(o.source_id, net);
  if (!quiet) await alertSettled(o.device_id, { ...o, ...result });
  return true;
}

/** Add one settled result to a signal source's track record. */
export async function creditSource(sourceId, net) {
  const [src] = await findRows("signal_sources", { id: sourceId }, { limit: 1 });
  if (!src) return;
  await updateRow("signal_sources", sourceId, {
    settled_signals: src.settled_signals + 1,
    winning_signals: src.winning_signals + (net > 0 ? 1 : 0),
    total_pnl_pct: Number((Number(src.total_pnl_pct) + net).toFixed(6)),
  });
}

