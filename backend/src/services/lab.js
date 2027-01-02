/**
 * The strategy lab: where strategies prove themselves before anyone risks money.
 *
 *   learn   builds a version of each strategy from past prices and finished
 *           practice trades, and lets it compete with the version in use
 *   scan    looks for purchases and opens practice trades
 *   settle  closes them at their stop, target or time limit, at live prices
 *
 * The lab trades once for everybody. Each user's own practice or live trades
 * are copies of its fresh picks, made in `autoexec.js`.
 */
import { predictProbability } from "../ml/logistic.js";
import { runOnnx, toOnnx } from "../ml/onnx.js";
import { build, isChoosy } from "../ml/lab/build.js";
import { againstBitcoin, costOf, judge } from "../ml/lab/record.js";
import { BAR_MS, FEATURES, STRATEGIES, STRATEGY_IDS, WARMUP, featuresAt, isInvented, levels, series, strategyOf, wants } from "../ml/lab/strategies.js";
import { describe, ruleId, validRule } from "../ml/lab/inventor.js";
import { profileFor } from "../ml/chains.js";
import { TtlCache } from "../core/cache.js";
import { everyRow, findRows, insertNew, insertRow, loadState, saveState, updateWhere } from "../store.js";
import { UNIVERSE, bitcoinYear, listedCoins, market, moodHistory } from "./bars.js";
import { listedTicker, pairByAddress } from "./data.js";
import { isStable } from "./movers.js";
import { pickedCoins, savedPools, watchList } from "./performers.js";
import { newCoins } from "./newcoins.js";
import { gather, priceIsOff, readEvidence } from "./evidence.js";
import { sourceRecord, updateSourceRecord } from "./sourceRecord.js";
import { refusedTips } from "./signals/hindsight.js";
import { exitReason } from "./onchain/trade.js";
import { brain } from "./brain.js";
import { arbValue, arbitrageView } from "./arbitrage.js";
import { checkToken } from "./onchain/tokencheck.js";
import { isTokenAddress } from "./onchain/chains.js";

const HOUR = 3600_000;
const DAY = 24 * HOUR;
/** A pick older than this is no longer the trade that was judged. */
export const FRESH_MS = 20 * 60_000;
/** Strategies only act soon after a bar closes. */
const ENTRY_WINDOW_MS = HOUR;

const cache = new TtlCache({ max: 20, staleMs: 0, name: "lab" });
export const forget = () => cache.clear();

/* ── versions ─────────────────────────────────────────────────────────────── */

const versionsWith = (status) => findRows("strategy_versions", { status }, { limit: 50 });
/** Arbitrage runs by itself, in `arbitrage.js`. */
const inUse = async () => (await Promise.all([versionsWith("active"), versionsWith("testing")])).flat().filter((v) => !strategyOf(v.strategy)?.arbitrage);
const settledOf = async (versionId) =>
  (await findRows("lab_trades", { version_id: versionId, status: "settled" }, { order: "opened_at.desc", limit: 1000 })).filter((t) => !t.skipped_reason).reverse();

/** Serve through ONNX only when it agrees with the model it was made from. */
async function exportModel(model) {
  if (!model) return null;
  const base64 = toOnnx(model).toString("base64");
  const row = model.scaler.mean.map((m, i) => m + model.scaler.std[i] * (i % 2 ? 0.7 : -0.4));
  try {
    const [p] = await runOnnx(`check:${Date.now()}`, base64, [row]);
    if (Math.abs(p - predictProbability(model, row)) < 1e-4) return base64;
    console.warn("[lab] the ONNX copy disagrees with its model; using the model directly");
  } catch (err) {
    console.warn("[lab] ONNX check failed:", err.message);
  }
  return null;
}

/** P(win) for one entry. Null means this version has no model yet. */
export async function score(v, x) {
  if (v.onnx) {
    try {
      return (await runOnnx(v.id, v.onnx, [x]))[0];
    } catch (err) {
      if (!v.model) throw err; // an imported model has nothing to fall back to
      console.warn("[lab] ONNX failed, using the model directly:", err.message);
    }
  }
  return v.model ? predictProbability(v.model, x) : null;
}

async function save(strategy, built, status) {
  return insertRow("strategy_versions", {
    strategy,
    status,
    source: isInvented(strategy) ? "invented" : "built",
    params: built.params,
    model: built.model,
    onnx: await exportModel(built.model),
    threshold: built.threshold,
    backtest: built.backtest,
    activated_at: status === "active" ? new Date().toISOString() : null,
  });
}

const averageOf = (trades) => (trades.length ? trades.reduce((s, t) => s + Number(t.return_pct), 0) / trades.length : null);
const TRIAL_TRADES = 20;
const TRIAL_MAX_DAYS = 45;

/** All finished trades of a strategy that carry what the model saw, refused ones included. */
export async function practiceOf(id, { max = 1000 } = {}) {
  const rows = [];
  for (;;) {
    const page = await findRows("lab_trades", { strategy: id, status: "settled" }, { order: "opened_at.desc", limit: 1000, offset: rows.length });
    rows.push(...page);
    if (page.length < 1000 || rows.length >= max) break;
  }
  return rows
    .filter((t) => Array.isArray(t.features) && t.features.length === (strategyOf(id).features ?? FEATURES).length)
    .map((t) => ({ t: Date.parse(t.opened_at), ret: Number(t.return_pct), x: t.features }));
}

/** While the weekly training on every coin is running, the app leaves new versions to it. */
const WEEKLY = "weekly_training";
const weeklyRuns = async (now) => now - Date.parse((await loadState(WEEKLY))?.at ?? 0) < 15 * DAY;

/** Has the version on trial beaten the one in use, over the same period? */
export function trialVerdict(candidate, active, startedAt, now = Date.now()) {
  const since = active.filter((t) => Date.parse(t.opened_at) >= Date.parse(startedAt));
  const [a, b] = [averageOf(candidate), averageOf(since)];
  if (candidate.length >= TRIAL_TRADES && a > 0 && a > (b ?? 0)) return "promote";
  return now - Date.parse(startedAt) > TRIAL_MAX_DAYS * DAY || (candidate.length >= 2 * TRIAL_TRADES && a <= 0) ? "retire" : "wait";
}

const setStatus = (v, from, to) =>
  updateWhere("strategy_versions", { id: v.id, status: from }, { status: to, ...(to === "active" ? { activated_at: new Date().toISOString() } : to === "retired" ? { retired_at: new Date().toISOString() } : {}) });

/**
 * Improve every strategy. A version already in use is never overwritten: a new
 * one trades beside it, on paper, and replaces it only by doing better.
 *
 * @param built versions made elsewhere, by the weekly training: `{ strategy: version }`
 */
export async function learn({ force = false, history, mood, built: ready, now = Date.now() } = {}) {
  const report = {};
  await updateSourceRecord(now).catch((err) => console.warn("[lab] source record:", err.message));
  const due = [];
  const leave = !ready && !force && (await weeklyRuns(now));
  const own = [...new Set((await versionsWith("active")).map((v) => v.strategy).filter(isInvented))];
  for (const id of [...STRATEGY_IDS, ...own]) {
    if (strategyOf(id).arbitrage) continue; // a fixed rule, with nothing to learn
    const all = await findRows("strategy_versions", { strategy: id }, { limit: 20 });
    let active = all.find((v) => v.status === "active");
    const testing = all.find((v) => v.status === "testing");
    if (!active && testing) {
      // A promotion was interrupted halfway. Finish it.
      [active] = await setStatus(testing, "testing", "active");
      report[id] = "promoted";
      continue;
    }
    if (active && testing) {
      const verdict = trialVerdict(await settledOf(testing.id), await settledOf(active.id), testing.created_at, now);
      if (verdict === "promote") {
        await setStatus(active, "active", "retired");
        await setStatus(testing, "testing", "active");
      } else if (verdict === "retire") await setStatus(testing, "testing", "retired");
      report[id] = verdict === "promote" ? "promoted" : verdict === "retire" ? "trial ended" : "trial running";
      continue;
    }
    const age = active ? now - Date.parse(all[0].created_at) : Infinity;
    const fresh = active ? (await settledOf(active.id)).filter((t) => Date.parse(t.settled_at) > Date.parse(all[0].created_at)).length : 0;
    const firstWide = ready && active && all[0].source === "built" && !all[0].backtest?.dataset && !strategyOf(id).practiceOnly;
    if (active && (leave || (isInvented(id) && !ready?.[id]))) {
      report[id] = "the weekly training builds the next version";
      continue;
    }
    if (active && !force && !firstWide && !ready?.[id]?.improved && !(age > 7 * DAY && fresh >= 10) && !(age > 21 * DAY)) {
      report[id] = "up to date";
      continue;
    }
    due.push({ id, active });
  }
  if (due.length) {
    const needsHistory = !ready && due.some((d) => !strategyOf(d.id).practiceOnly);
    // Half at a time: quick, and still inside the free limits.
    const bars = history ?? (needsHistory ? Object.assign({}, ...(await Promise.all([0, 1].map((k) => market(UNIVERSE.filter((_, i) => i % 2 === k), 3000, { gapMs: 1500 }))))) : {});
    const moodAt = ready ? null : (mood ?? (await moodHistory())).at;
    for (const { id, active } of due) {
      if (!ready && !strategyOf(id).practiceOnly && !(bars.BTC?.length > 1000)) {
        report[id] = "no price history available";
        continue;
      }
      const built = ready ? ready[id] : build(id, bars, { moodAt, practice: await practiceOf(id) });
      if (!built) {
        report[id] = "too few trades in history";
        continue;
      }
      // Rebuilding a rule without a model would only copy the version in use.
      if (active && !built.model && JSON.stringify(active.params) === JSON.stringify(built.params)) {
        report[id] = "nothing new to learn yet";
        continue;
      }
      await save(id, built, active ? "testing" : "active");
      report[id] = active ? "new version on trial" : "ready";
    }
  }
  forget();
  if (ready) await saveState(WEEKLY, { at: new Date(now).toISOString() });
  await saveState("lab_learn", { at: new Date(now).toISOString(), report });
  return report;
}

/** How many strategies of its own the app runs at once. More would only add lucky ones. */
export const MAX_INVENTED = 6;
const INVENTED_TRADES = 20;
const INVENTED_MAX_DAYS = 90;

/**
 * Put strategies the app wrote to work on practice money, and retire the ones
 * that did not live up to their test.
 * @param made `{ id: { params, model, threshold, backtest } }`
 */
export async function adopt(made = {}, now = Date.now()) {
  const out = { added: [], retired: [], full: 0 };
  const mine = (await versionsWith("active")).filter((v) => isInvented(v.strategy));
  let running = 0;
  for (const v of mine) {
    const trades = await settledOf(v.id);
    const firstAt = Math.min(...(await findRows("strategy_versions", { strategy: v.strategy }, { limit: 50 })).map((x) => Date.parse(x.created_at)));
    const failed = trades.length >= INVENTED_TRADES && averageOf(trades) <= 0;
    const idle = trades.length < INVENTED_TRADES && now - firstAt > INVENTED_MAX_DAYS * DAY;
    if (!failed && !idle) {
      running++;
      continue;
    }
    for (const t of await findRows("strategy_versions", { strategy: v.strategy, status: "testing" }, { limit: 5 })) await setStatus(t, "testing", "retired");
    await setStatus(v, "active", "retired");
    out.retired.push(describe(v.params, v.strategy).name);
  }
  for (const [id, built] of Object.entries(made)) {
    const rule = validRule(built?.params);
    if (!rule || ruleId(rule) !== id) continue;
    // A rule that already had its chance does not get another.
    if ((await findRows("strategy_versions", { strategy: id }, { limit: 1 })).length) continue;
    if (running >= MAX_INVENTED) {
      out.full++;
      continue;
    }
    await save(id, { ...built, params: rule }, "active");
    running++;
    out.added.push(describe(rule).name);
  }
  forget();
  return out;
}

/** Trades the model turned down are still followed to the end, or nobody could tell whether it was right. */
export const UNLIKELY = "the AI expected a loss";

/* ── finding trades ───────────────────────────────────────────────────────── */

async function open(v, pick) {
  const t = {
    strategy: v.strategy,
    version_id: v.id,
    chain: "cex",
    token_mint: null,
    venue: "cex",
    skipped_reason: null,
    ...pick,
    status: "open",
    opened_at: new Date().toISOString(),
  };
  return (await insertNew("lab_trades", [t], ["version_id", "symbol", "chain", "bar_at"]))[0] ?? null;
}

/** A choosy strategy buys at most this many at once. Coins move together, so ten favourites are nearly one bet. */
const MAX_SPOTS = 3;
const closest = (rows) => rows.sort((a, b) => b.p - b.need - (a.p - a.need)).slice(0, 3).map(({ symbol, chain, p, need }) => ({ symbol, chain, score: Number(p.toFixed(3)), needs: Number(need.toFixed(3)) }));

/** Exchange coins: the standard list, whatever is rising or busiest, and the ones users picked. Once per closed four-hour bar. */
async function scanListed(versions, evidence, { bars, now, picked, watched }) {
  const lastClose = Math.floor(now / BAR_MS) * BAR_MS;
  if (now - lastClose > ENTRY_WINDOW_MS) return [];
  const done = await loadState("lab_scan");
  if (done?.bar === lastClose && !bars) return [];
  const more = watched ?? (bars ? [] : await watchList().catch((err) => (console.warn("[lab] watch list:", err.message), [])));
  const data = bars ?? (await market([...new Set([...UNIVERSE, ...more, ...picked.listed])], 260, { gapMs: 100 }));
  if (!data.BTC) throw new Error("no Bitcoin prices, so the market cannot be judged");
  const btc = series(data.BTC);
  const holding = new Set((await findRows("lab_trades", { status: "open" }, { limit: 1000 })).filter((t) => !t.skipped_reason).map((t) => `${t.version_id}:${t.symbol}`));
  const opened = [];
  const liked = [];
  let looked = 0;
  for (const [symbol, list] of Object.entries(data)) {
    const c = series(list);
    const i = c.n - 1;
    if (i < WARMUP) continue; // too new to judge
    const extra = !UNIVERSE.includes(symbol) && !more.includes(symbol);
    const price = evidence.listed[symbol]?.price;
    // Only the bar that just closed counts, and only if the price is still near it.
    if (c.t[i] + BAR_MS !== lastClose || !(price > 0) || Math.abs(price - c.close[i]) > 0.5 * c.atr[i]) continue;
    if (priceIsOff(evidence, symbol, price)) {
      console.warn(`[lab] ${symbol}: exchanges disagree about the price, so it is left alone`);
      continue;
    }
    const e = readEvidence(evidence, { symbol }, now);
    looked++;
    const x = featuresAt(c, i, btc, btc.n - 1, { mood: e.mood, flow: e.flow, funding: e.funding * 1e4 });
    for (const v of versions) {
      if (holding.has(`${v.id}:${symbol}`) || !wants(v.strategy, v.params, c, i, btc, btc.n - 1)) continue;
      const p = await score(v, x);
      const unlikely = p !== null && p < Number(v.threshold);
      const { stop, target } = levels(v.strategy, v.params, price, c.atr[i]);
      const trade = {
        symbol, entry_price: price, stop_loss: stop, take_profit: target, probability: p, features: x, evidence: extra ? { ...e, picked: true } : e,
        skipped_reason: unlikely ? UNLIKELY : e.against, bar_at: new Date(lastClose).toISOString(), due_at: new Date(now + v.params.maxBars * BAR_MS).toISOString(),
      };
      if (!isChoosy(v.strategy)) opened.push(await open(v, trade));
      else if (p !== null) liked.push({ v, trade, symbol, chain: "cex", p, need: Number(v.threshold) });
    }
  }
  // It turns down nearly everything, so only its favourites are written down.
  for (const list of Map.groupBy(liked, (l) => l.v.id).values()) {
    for (const l of list.filter((x) => x.p >= x.need).sort((a, b) => b.p - a.p).slice(0, MAX_SPOTS)) opened.push(await open(l.v, l.trade));
  }
  await saveState("watch_listed", { at: now, coins: looked, closest: closest(liked.filter((l) => l.v.status === "active")) });
  await saveState("lab_scan", { bar: lastClose });
  return opened.filter(Boolean);
}

/** What the on-chain strategy needs to see. Null when it does. */
export function onchainProblem(pair) {
  const floor = profileFor(pair.chain).minLiquidityUsd;
  if (!(pair.liquidity_usd >= floor)) return "too little money in the pool";
  if (!(pair.volume_h24 >= 0.5 * pair.liquidity_usd)) return "too little trading";
  if (!(pair.change_1h >= 3 && pair.change_1h <= 30)) return "not rising steadily";
  if (!(pair.change_24h > 0 && pair.change_24h <= 150)) return "already ran too far, or falling";
  if (!(pair.buys_1h > 1.2 * pair.sells_1h)) return "sellers are as active as buyers";
  return null;
}

/** What rules a coin out for the strategy that scores every coin. Only what makes it unsellable, or not worth scoring. */
export function scoutProblem(pair) {
  if (!(pair.liquidity_usd >= profileFor(pair.chain).minLiquidityUsd)) return "too little money in the pool";
  if (!(pair.volume_h24 >= 0.1 * pair.liquidity_usd) || !(pair.buys_1h + pair.sells_1h >= 10)) return "too little trading";
  if (isStable(pair.symbol) || !(Math.abs(pair.change_24h) >= 2)) return "it hardly moves";
  if (!(Math.abs(pair.change_1h) <= 30 && pair.change_24h <= 150)) return "moving too wildly";
  return null;
}

/** What the on-chain models see, in the order `STRATEGIES.onchain.features` names it. */
export const onchainInputs = (pair, { btc = 0, mood = 0, flow = 0 }) =>
  [pair.change_1h / 100, pair.change_24h / 100, Math.log10(pair.liquidity_usd), pair.buys_1h / (pair.buys_1h + pair.sells_1h || 1), pair.volume_h24 / pair.liquidity_usd, btc / 100, mood, flow]
    .map((n) => (Number.isFinite(n) ? n : 0));

/** On-chain coins: the ones users picked, whatever is moving now, and new coins. */
async function scanOnchain(v, evidence, { now, picked, fresh = [], pairOf = pairByAddress, safe = checkToken }) {
  const wanted = new Map();
  const want = (chain, address) => address && isTokenAddress(chain, address) && wanted.set(`${chain}:${address}`, { chain, address });
  const moving = new Set(evidence.moves.filter((m) => m.kind === "dex_spike" && m.side === "buy").map((m) => `${m.chain}:${m.to_address}`));
  for (const c of picked.onchain) want(c.chain, c.address);
  for (const m of evidence.moves) if (m.kind === "dex_spike" && m.side === "buy" && now - Date.parse(m.ts) < HOUR) want(m.chain, m.to_address);
  for (const c of fresh) want(c.chain, c.address);
  const born = new Map(fresh.map((c) => [`${c.chain}:${c.address}`, c.born_at]));
  const holding = new Set((await findRows("lab_trades", { status: "open", strategy: v.strategy }, { limit: 1000 })).filter((t) => !t.skipped_reason).map((t) => `${t.version_id}:${t.token_mint}`));
  const btc = evidence.listed.BTC?.change_24h ?? 0;
  const opened = [];
  for (const { chain, address } of [...wanted.values()].slice(0, 60)) {
    if (holding.has(`${v.id}:${address}`)) continue;
    const pair = await pairOf(chain, address).catch(() => null);
    if (!(pair?.price_usd > 0) || onchainProblem(pair)) continue;
    // The same safety check a real purchase must pass, or practice would flatter us.
    const risks = await safe(chain, address).catch((err) => [err.message]);
    if (risks.length) continue;
    const e = readEvidence(evidence, { symbol: pair.symbol, address }, now);
    const x = onchainInputs(pair, { btc, mood: e.mood, flow: e.flow });
    const p = await score(v, x);
    const unlikely = p !== null && p < Number(v.threshold);
    const { stop, target } = levels(v.strategy, v.params, pair.price_usd);
    const key = `${chain}:${address}`;
    const seen = born.has(key) ? { ...e, born_at: born.get(key), lines: [...(e.lines ?? []), "This is a new coin, so it is riskier than most."] } : e;
    opened.push(await open(v, {
      symbol: pair.symbol, chain: pair.chain, token_mint: address, venue: "dex", entry_price: pair.price_usd, stop_loss: stop, take_profit: target,
      probability: p, features: x, evidence: moving.has(key) || born.has(key) ? seen : { ...seen, picked: true }, skipped_reason: unlikely ? UNLIKELY : e.against,
      bar_at: new Date(Math.floor(now / BAR_MS) * BAR_MS).toISOString(), due_at: new Date(now + v.params.maxBars * BAR_MS).toISOString(),
    }));
  }
  return opened.filter(Boolean);
}

/** Every coin the collector reads, on all chains. Scored from the saved reading first, so only the favourites cost a request. */
async function scanScout(v, evidence, { now, poolsOf = savedPools, pairOf = pairByAddress, safe = checkToken }) {
  const pools = (await poolsOf()).filter((p) => isTokenAddress(p.chain, p.address) && !scoutProblem(p));
  const chains = new Set(pools.map((p) => p.chain)).size;
  const need = Number(v.threshold);
  const btc = evidence.listed.BTC?.change_24h ?? 0;
  const judged = async (pair) => {
    const e = readEvidence(evidence, { symbol: pair.symbol, address: pair.address }, now);
    const x = onchainInputs(pair, { btc, mood: e.mood, flow: e.flow });
    return { e, x, p: await score(v, x) };
  };
  const liked = [];
  // Until it has learned enough there is no model, and it only watches.
  if (v.model || v.onnx) for (const pair of pools) liked.push({ pair, symbol: pair.symbol, chain: pair.chain, need, ...(await judged(pair)) });
  if (v.status === "active") await saveState("watch_onchain", { at: now, coins: pools.length, chains, closest: closest(liked) });
  const holding = new Set((await findRows("lab_trades", { status: "open", strategy: v.strategy }, { limit: 1000 })).filter((t) => t.version_id === v.id).map((t) => t.token_mint));
  const opened = [];
  for (const { pair: saved } of liked.filter((l) => l.p >= need && !holding.has(l.pair.address)).sort((a, b) => b.p - a.p).slice(0, 6)) {
    if (opened.length >= MAX_SPOTS) break;
    const pair = await pairOf(saved.chain, saved.address).catch(() => null);
    if (!(pair?.price_usd > 0) || scoutProblem(pair)) continue;
    const { e, x, p } = await judged(pair); // minutes later, it may look different
    if (!(p >= need) || (await safe(saved.chain, saved.address).catch((err) => [err.message])).length) continue;
    const { stop, target } = levels(v.strategy, v.params, pair.price_usd);
    const row = await open(v, {
      symbol: pair.symbol, chain: saved.chain, token_mint: saved.address, venue: "dex", entry_price: pair.price_usd, stop_loss: stop, take_profit: target,
      probability: p, features: x, evidence: e, skipped_reason: e.against, bar_at: new Date(Math.floor(now / BAR_MS) * BAR_MS).toISOString(), due_at: new Date(now + v.params.maxBars * BAR_MS).toISOString(),
    });
    if (row) opened.push(row);
  }
  return opened;
}

/** How much of the market the AI is looking at, and which coins come closest to a purchase. */
export async function watching(now = Date.now()) {
  const [listed, onchain] = await Promise.all([loadState("watch_listed"), loadState("watch_onchain")]);
  const part = (w, maxAge) => (w && now - w.at < maxAge ? { ...w, at: new Date(w.at).toISOString() } : null);
  return { listed: part(listed, 9 * HOUR), onchain: part(onchain, HOUR) };
}

/** Look for purchases and open practice trades. Builds the strategies first if there are none. */
export async function scan(opts = {}) {
  const now = opts.now ?? Date.now();
  let versions = await inUse();
  if (!versions.length) {
    await learn(opts);
    versions = await inUse();
  }
  const [evidence, picked, fresh] = await Promise.all([opts.evidence ?? gather(), pickedCoins().catch((err) => (console.warn("[lab] picked coins:", err.message), { listed: [], onchain: [] })), newCoins(now).then((r) => r.coins).catch(() => [])]);
  const on = (id) => versions.filter((v) => v.strategy === id);
  const listed = versions.filter((v) => !strategyOf(v.strategy).onchain);
  const results = await Promise.allSettled([scanListed(listed, evidence, { ...opts, now, picked }), ...on("onchain").map((v) => scanOnchain(v, evidence, { fresh, ...opts, now, picked })), ...on("scout").map((v) => scanScout(v, evidence, { ...opts, now }))]);
  for (const r of results) if (r.status === "rejected") console.warn("[lab] scan failed:", r.reason?.message);
  const opened = results.flatMap((r) => r.value ?? []);
  if (opened.length) forget();
  return opened;
}

/* ── closing trades ───────────────────────────────────────────────────────── */

/** Live price of a listed or on-chain coin. */
export async function priceNow({ venue, chain, symbol, token_mint }) {
  if (venue === "arb") return arbValue(token_mint);
  if (venue === "dex") return (await pairByAddress(chain, token_mint))?.price_usd ?? null;
  // The list does not hold every coin a person may buy. Without a price, a stop loss never fires.
  return (await listedCoins().catch(() => ({})))[symbol]?.price ?? (await listedTicker(symbol))?.price_usd ?? null;
}

export async function settle({ priceOf = priceNow, now = Date.now() } = {}) {
  const rows = await everyRow("lab_trades", { status: "open" }, { order: "opened_at.asc,id.asc" });
  let closed = 0;
  for (const t of rows) {
    const price = await priceOf(t).catch(() => null);
    let why = price ? exitReason(t, price, now) : null;
    // A pool that vanished is a total loss, and leaving it out would flatter the record.
    const gone = !price && t.venue === "dex" && now - Date.parse(t.due_at) > DAY;
    if (gone) why = "the coin could no longer be sold";
    if (!why) continue;
    const ret = gone ? -1 : price / Number(t.entry_price) - 1 - costOf(t.venue);
    const hit = await updateWhere("lab_trades", { id: t.id, status: "open" }, {
      status: "settled", exit_price: price ?? 0, exit_reason: why, return_pct: Number(ret.toFixed(6)), settled_at: new Date(now).toISOString(),
    });
    closed += hit.length;
  }
  if (closed) forget();
  return { open: rows.length - closed, closed };
}

/* ── standing ─────────────────────────────────────────────────────────────── */

/** Each strategy's record, and whether it has earned real money. */
export function standings() {
  return cache.fetch("standings", async () => {
    const [active, testing] = await Promise.all([versionsWith("active"), versionsWith("testing")]);
    const own = active.filter((v) => isInvented(v.strategy)).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).map((v) => v.strategy);
    return Promise.all([...STRATEGY_IDS, ...own].map(async (id) => {
      const v = active.find((x) => x.strategy === id);
      const invented = isInvented(id);
      const { practiceOnly = false, arbitrage = false, choosy = false } = strategyOf(id);
      const { name, plain } = invented ? describe(v.params, id) : STRATEGIES[id];
      if (!v) return { id, name, plain, level: "preparing", missing: [], open: 0 };
      const changed = v.params?.changes ?? [];
      const [practice, open] = await Promise.all([settledOf(v.id), findRows("lab_trades", { version_id: v.id, status: "open" }, { limit: 500 })]);
      return {
        id, name, plain,
        ...judge({ practice, heldOut: v.backtest?.returns ?? [], practiceOnly: practiceOnly || v.source === "imported", chosen: invented || changed.length > 0 }),
        /** What the improver changed. It was picked for its results on past prices, so only practice can vouch for it. */
        changes: changed,
        by_ai: invented,
        arbitrage,
        practice_only: practiceOnly,
        /** It scores every coin, and has not seen enough endings to begin. */
        collecting: choosy && !v.model && !v.onnx,
        open: open.filter((t) => !t.skipped_reason).length,
        /** Bitcoin over the same hours as its trades on past prices. */
        bitcoin_held_out: v.backtest?.held_out_btc ?? null,
        ended: practice.map((t) => ({ from: Date.parse(t.opened_at), to: Date.parse(t.settled_at), ret: Number(t.return_pct) })),
        version: { id: v.id, since: v.activated_at, model: Boolean(v.model || v.onnx), onnx: Boolean(v.onnx), filters: Number(v.threshold) > 0, trained_on: v.backtest?.trained_on ?? null, source: v.source },
        trial: testing.some((x) => x.strategy === id),
      };
    }));
  }, 60_000);
}

/** Strategies the admin switched off for everybody. They keep practising, so their record goes on. */
export const strategiesOffForAll = async () => (await loadState("strategies_off")) ?? [];
export async function setStrategyForAll(id, on) {
  const off = (await strategiesOffForAll()).filter((x) => x !== id);
  await saveState("strategies_off", on ? off : [...off, id]);
}

/** Strategies this user copies: everything not losing, minus the ones they or the admin turned off. */
export async function followed(settings) {
  const off = new Set([...(Array.isArray(settings?.strategies_off) ? settings.strategies_off : []), ...(await strategiesOffForAll())]);
  return (await standings()).filter((s) => !off.has(s.id) && s.level !== "weak" && s.level !== "preparing");
}

/** Purchases found in the last few minutes that nobody should be warned off. */
export async function freshPicks(now = Date.now()) {
  const active = new Set((await versionsWith("active")).map((v) => v.id));
  return (await findRows("lab_trades", { status: "open" }, { order: "opened_at.desc", limit: 200 }))
    // Arbitrage is copied the moment it is found. Minutes later the prices are gone.
    .filter((t) => t.venue !== "arb" && active.has(t.version_id) && !t.skipped_reason && now - Date.parse(t.opened_at) < FRESH_MS);
}

/** Were the purchases it turned down worth turning down? */
async function blockedRecord() {
  const rows = (await findRows("lab_trades", { status: "settled" }, { order: "opened_at.desc", limit: 1000 })).filter((t) => t.skipped_reason && t.venue !== "arb");
  const part = (list) => ({ trades: list.length, average: averageOf(list) });
  return { evidence: part(rows.filter((t) => t.skipped_reason !== UNLIKELY)), model: part(rows.filter((t) => t.skipped_reason === UNLIKELY)), tips: await refusedTips() };
}

/** Fewer finished trades than this say nothing beside Bitcoin. */
const FEW = 5;

export async function report() {
  const [strategies, sources, blocked, last, recent, arbitrage, writing, watch, btc, improving] = await Promise.all([
    standings(),
    sourceRecord(),
    blockedRecord(),
    loadState("lab_learn"),
    findRows("lab_trades", {}, { order: "opened_at.desc", limit: 60 }),
    arbitrageView(),
    loadState("inventor"),
    watching(),
    bitcoinYear(),
    loadState("improver"),
  ]);
  const active = new Set(strategies.map((s) => s.version?.id));
  const { referee = null, users_trades = 0, at = null } = await brain();
  return {
    strategies: strategies.map(({ ended = [], ...s }) => ({ ...s, bitcoin: ended.length >= FEW ? againstBitcoin(ended, btc) : null })),
    arbitrage,
    watching: watch,
    /** What the last round of improving them tried. */
    improving: improving ? { at: improving.at, tried: improving.tried, started: improving.better.filter((b) => b.started).map((b) => b.name) } : null,
    /** What the last round of writing strategies tried. */
    writing: writing ? { at: writing.at, tried: writing.tried, checked: writing.checked, added: writing.added } : null,
    referee: { at, users_trades, has_vote: Boolean(referee?.helps), record: referee?.record ?? null },
    sources,
    blocked,
    last_learned: last?.at ?? null,
    trades: recent.filter((t) => active.has(t.version_id) && !t.skipped_reason).slice(0, 30).map(({ features: _f, version_id: _v, ...t }) => t),
  };
}

/** What the lab thinks of one listed coin right now, for the coin's own page. Null when it has no view. */
export async function viewOf(symbol) {
  return cache.fetch(`view:${symbol}`, async () => {
    if (!UNIVERSE.includes(symbol) && !(await pickedCoins()).listed.includes(symbol)) return null;
    const names = await standings();
    if (names.every((s) => s.level === "preparing")) return null;
    const active = new Set(names.map((s) => s.version?.id));
    const pick = (await findRows("lab_trades", { status: "open", symbol }, { order: "opened_at.desc", limit: 20 }))
      .find((t) => active.has(t.version_id) && !t.skipped_reason && t.venue === "cex");
    const evidence = readEvidence(await gather(), { symbol });
    return { pick: pick ?? null, strategy: pick ? names.find((s) => s.id === pick.strategy) : null, evidence };
  }, 60_000);
}

