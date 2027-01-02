/**
 * The auto-executor: copies the strategy lab's picks into each user's account.
 *
 *  1. It cannot place a live order by itself. Everything is practice unless the
 *     user went live, and then every order passes the trade gate, which only
 *     lets a proven strategy through.
 *  2. Every decision is recorded, refusals included, so a quiet week can be told
 *     apart from a broken one.
 */

import { config } from "../config.js";
import { arbValue } from "./arbitrage.js";
import { tradingPair } from "./exchange.js";
import { marketSnapshot } from "./snapshot.js";
import { chainBreaker, profileFor, allChainStatus } from "../ml/chains.js";
import { costOf } from "../ml/lab/record.js";
import { STRATEGIES } from "../ml/lab/strategies.js";
import { riskProfile } from "../ml/riskprofile.js";
import { sizeFor } from "./evidence.js";
import { followed, freshPicks, standings } from "./lab.js";
import { choiceOf } from "./performers.js";
import { checkPrerequisites, liveReadiness } from "./gate.js";
import { GUARD, purchaseCap } from "./guard.js";
import { planOrder, executeOrder, liveTradingEnabled, riskOf, settleOrder } from "./executor.js";
import { alertOrder, alertProposal } from "./tradealerts.js";
import { findRows, getSettings, insertRow } from "../store.js";
import { PROPOSAL_STATUS, buildProposal, isLive } from "./assisted.js";
import { PRACTICE, practiceCash } from "./practiceAccount.js";
import { skipReason } from "./onchain/trade.js";
import { capabilities } from "./capabilities.js";

/**
 * A record of one executor decision.
 *
 * Refusals are recorded as carefully as trades. Without them, a malfunctioning
 * executor and a selective one look identical from outside: both produce no
 * orders.
 */
export function logDecision(entry) {
  return insertRow("research_logs", {
    device_id: entry.deviceId,
    token: entry.symbol,
    data_json: {
      kind: "auto_exec",
      chain: entry.chain,
      action: entry.action, // "traded" | "skipped" | "refused"
      reasons: entry.reasons ?? [],
      confidence: entry.confidence ?? null,
      probability: entry.probability ?? null,
      liquidity_usd: entry.liquidity_usd ?? null,
      notional_usd: entry.notional_usd ?? null,
      mode: entry.mode ?? "paper",
    },
    signal: entry.action === "traded" ? entry.side : "HOLD",
    confidence: entry.confidence ?? 0,
  }).catch((err) => {
    console.warn("[autoexec] decision log failed:", err.message);
  });
}

/**
 * Turn one of the lab's fresh picks into this user's own trade.
 *
 * Exported separately from the sweep so it can be tested directly.
 *
 * @returns `{ action, reasons }`. Never throws for an ordinary refusal.
 */
export async function considerPick({ deviceId, pick, settings, snapshotFn = marketSnapshot }) {
  const { symbol, chain } = pick;
  if (settings?.trading_mode === "live" && !liveTradingEnabled()) return { action: "skipped", reasons: ["real-money trading is closed for the whole app right now"], quiet: true };
  const profile = profileFor(chain);
  const breaker = chainBreaker(chain);
  if (!breaker.canTrade()) return { action: "skipped", reasons: [`${profile.label} is halted: ${breaker.reason}`] };

  const mode = settings?.trading_mode === "live" ? "live" : "paper";
  const mine = await findRows("orders", { device_id: deviceId, symbol, mode }, { limit: 50 });
  if (mine.some((o) => o.lab_trade_id === pick.id)) return { action: "skipped", reasons: ["already copied"], quiet: true };
  if (mine.some((o) => o.side === "BUY" && o.chain === orderChain(pick) && /^(filled_|submitted|submitting|closing)/.test(o.status))) {
    return { action: "skipped", reasons: ["you already hold this coin"], quiet: true };
  }

  const snapshot = await snapshotFn({ symbol, ...(chain === "cex" ? {} : { chain, address: pick.token_mint }) }).catch(() => null);
  const price = Number(snapshot?.price_usd);
  if (!(price > 0)) return { action: "skipped", reasons: [`no price for ${symbol}`] };
  if (Math.abs(price / Number(pick.entry_price) - 1) > (chain === "cex" ? 0.01 : 0.03)) return { action: "skipped", reasons: ["the price already moved away"] };
  // Liquidity can leave between the pick and now, so it is checked again.
  if (profile.kind === "dex" && !(Number(snapshot.liquidity_usd) >= profile.minLiquidityUsd)) return { action: "skipped", reasons: ["too little money in the pool to sell again safely"] };

  const strategy = STRATEGIES[pick.strategy] ?? (await standings()).find((s) => s.id === pick.strategy) ?? { name: "AI strategy", plain: "" };
  const risk = riskProfile(Number.isFinite(settings?.risk_level) ? settings.risk_level : 50);
  let budget = Math.min(profile.maxNotionalUsd, risk.maxOrderUsd, settings?.max_order_usd ?? Infinity);
  if (mode === "live") {
    const { cap, free } = await purchaseCap(deviceId, settings, chain === "cex" ? "cex" : "dex", chain);
    // Most people keep money in one place. The others are passed over without a word.
    if (free === undefined || (free !== null && free < GUARD.minTradeUsd)) return { action: "skipped", reasons: [`you have no money to trade with on ${profile.label}`], quiet: true };
    budget = Math.min(budget, cap ?? Infinity, free ?? Infinity);
  }
  const plan = planOrder(
    snapshot,
    {
      signal: "LONG",
      confidence: pick.probability,
      stop_price: Number(pick.stop_loss),
      target_price: Number(pick.take_profit),
      reason: [`${strategy.name}: ${strategy.plain}`, ...(pick.evidence?.lines ?? [])].join(" "),
      model: pick.strategy,
      basis: "strategy",
    },
    { ...settings, trading_mode: mode, max_order_usd: budget * sizeFor(pick.evidence ?? { flow: 0 }), ...(mode === "live" ? { min_order_usd: 0.01 } : {}) },
  );
  // A small account's tenth is already the smallest trade there is, so being less sure can't shrink it further.
  if (mode === "live" && plan && plan.notional_usd < GUARD.minTradeUsd && budget >= GUARD.minTradeUsd) {
    Object.assign(plan, { notional_usd: GUARD.minTradeUsd, qty: Number((GUARD.minTradeUsd / plan.limit_price).toFixed(8)) });
  }
  if (!plan || plan.notional_usd < 5) return { action: "skipped", reasons: ["position too small to be worth the fee"] };
  Object.assign(plan, { strategy: pick.strategy, lab_trade_id: pick.id, probability: pick.probability, features: pick.features, due_at: pick.due_at });

  // Practice obeys the same number of open trades as real money.
  const open = (await Promise.all(["filled_paper", "filled_live"].map((status) => findRows("orders", { device_id: deviceId, status, mode }, { limit: 100 })))).flat();
  if (open.length >= risk.maxOpenPositions) return { action: "skipped", reasons: ["you already have as many open trades as your risk setting allows"] };

  if (mode === "paper" && (await practiceCash(deviceId, settings)) < PRACTICE.minTrade) return { action: "skipped", reasons: ["all your practice money is in open trades"] };

  const asks = capabilities(settings).asksFirst;
  if (mode === "live" || asks) {
    const asked = await findRows("proposals", { device_id: deviceId, symbol: plan.symbol }, { limit: 20 });
    const skip = asked.some((p) => isLive(p) && p.chain === plan.chain && (p.plan?.mode ?? "live") === mode)
      ? "this trade is already waiting for you"
      : asked.some((p) => p.status === PROPOSAL_STATUS.DECLINED && p.plan?.lab_trade_id === pick.id && (p.plan.mode ?? "live") === mode)
        ? "you already said no to this trade"
        : mode === "live" ? await skipReason(deviceId, plan) : null;
    if (skip) return { action: "skipped", reasons: [skip], quiet: true };
  }

  const gate = await checkPrerequisites({
    deviceId,
    symbol: tradingPair(plan.symbol),
    side: "buy",
    notionalUsd: plan.notional_usd,
    intent: mode,
    exchangeId: settings?.exchange_id ?? config.exchangeId,
    modelBasis: "strategy",
    strategy: pick.strategy,
    // The person decides on a trade they are asked about, as when they confirm it.
    confidence: asks ? undefined : pick.probability,
    venue: plan.venue,
    chain: plan.chain,
    breakerOverride: breaker,
    // Checked before asking, so nobody is asked to confirm a trade that would then be refused.
    ...(await riskOf(deviceId, mode)),
  });
  if (!gate.allowed) return { action: "refused", reasons: gate.failures.map((f) => f.detail), notional_usd: plan.notional_usd };

  if (asks) {
    const proposal = buildProposal({ ...plan, device_id: deviceId, amount: plan.qty }, {
      probUp: pick.probability,
      confidence: pick.probability,
      model: strategy.name,
      expectedMove: Number(pick.take_profit) / price - 1,
      costBps: costOf(plan.venue) * 1e4,
    });
    await insertRow("proposals", proposal);
    await alertProposal(deviceId, proposal);
    return { action: "proposed", reasons: ["waiting for you to confirm it"], notional_usd: plan.notional_usd };
  }

  const order = await executeOrder(deviceId, plan);
  await alertOrder(deviceId, order);
  const placed = /^(filled|submitted)/.test(order.status);
  return { action: placed ? "traded" : "refused", reasons: placed ? [] : [order.note], order, side: plan.side, notional_usd: plan.notional_usd, liquidity_usd: snapshot.liquidity_usd, mode };
}

/**
 * Copy one arbitrage trade into a practice account at the moment it was found.
 * It can't be confirmed first: the prices would be gone.
 */
export async function copyArbitrage(deviceId, trades) {
  const settings = (await getSettings(deviceId).catch(() => null)) ?? {};
  if (settings.autopilot === false || settings.trading_mode === "live" || capabilities(settings).asksFirst) return 0;
  const allowed = new Set((await followed(settings)).map((s) => s.id));
  const risk = riskProfile(Number.isFinite(settings.risk_level) ? settings.risk_level : 50);
  let copied = 0;
  for (const t of trades.filter((x) => allowed.has(x.strategy))) {
    const open = await findRows("orders", { device_id: deviceId, status: "filled_paper", mode: "paper" }, { limit: 100 });
    if (open.length >= risk.maxOpenPositions || (await findRows("orders", { device_id: deviceId, lab_trade_id: t.id, mode: "paper" }, { limit: 1 })).length) continue;
    const budget = Math.min(profileFor("cex").maxNotionalUsd, risk.maxOrderUsd, settings.max_order_usd ?? Infinity);
    const plan = planOrder({ symbol: t.symbol, chain: "cex", source: "arb", price_usd: 1 }, { signal: "LONG", reason: t.evidence.lines.join(" "), model: t.strategy, basis: "strategy" }, { ...settings, trading_mode: "paper", max_order_usd: budget });
    if (!plan || plan.notional_usd < PRACTICE.minTrade) continue;
    Object.assign(plan, { venue: "arb", token_mint: t.token_mint, stop_loss: null, take_profit: null, strategy: t.strategy, lab_trade_id: t.id, due_at: t.due_at });
    const order = await executeOrder(deviceId, plan);
    if (order.status === "filled_paper") copied++;
    // Both sides of a price gap are done at once, so it goes straight to the finished trades and the balance.
    const value = order.status === "filled_paper" && t.strategy === "arb_gap" ? await arbValue(t.token_mint).catch(() => null) : null;
    if (!(value && (await settleOrder(order, value, { why: "both sides were closed", cost: costOf("arb") })))) await alertOrder(deviceId, order);
  }
  return copied;
}

const orderChain = (pick) => (pick.chain === "cex" ? "binance" : pick.chain);

/** Copy the lab's fresh picks into one user's account, on paper or live. */
export async function runAutoExecutor(deviceId, { picks } = {}) {
  const settings = (await getSettings(deviceId).catch(() => null)) ?? {};
  if (settings.autopilot === false) return { ran: false, reason: "autopilot is switched off", traded: 0 };
  const allowed = new Set((await followed(settings)).map((s) => s.id));
  const choice = await choiceOf(deviceId, settings);
  if (choice.onlyMine && !choice.size) return { ran: false, reason: "you chose to trade only your own coins, and have not picked any", traded: 0 };
  const mine = (picks ?? (await freshPicks())).filter((p) => allowed.has(p.strategy) && choice.wants(p));
  const decisions = [];
  for (const pick of mine) {
    let d;
    try {
      d = await considerPick({ deviceId, pick, settings });
    } catch (err) {
      // One bad pick must never stop the rest.
      d = { action: "skipped", reasons: [`error: ${err.message}`] };
    }
    decisions.push({ symbol: pick.symbol, action: d.action, reasons: d.reasons });
    if (!d.quiet) await logDecision({ deviceId, symbol: pick.symbol, chain: pick.chain, confidence: pick.probability, ...d });
  }
  return { ran: true, at: new Date().toISOString(), considered: mine.length, traded: decisions.filter((d) => d.action === "traded").length, decisions };
}

/** Live-trading readiness, for the mode-switch confirmation dialog. */
export async function readiness(deviceId) {
  return liveReadiness(deviceId);
}

/** Per-chain breaker status for the dashboard. */
export function status() {
  return { chains: allChainStatus() };
}
