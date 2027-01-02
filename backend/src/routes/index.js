import { Router } from "express";
import { TELEGRAM_ONLY, isDeviceId, issueToken, telegramIdentity, verifyInitData } from "../auth.js";
import { config, productionProblems, usingSupabase } from "../config.js";
import { deleteRow, editSettings, encryptSecret, ensureUser, findRows, getProgress, getSettings, insertRow, listCollection, setProgress, updateWhere, verifySupabase } from "../store.js";
import { setTradingMode } from "../services/gate.js";
import { ARB_EXCHANGES } from "../services/arbitrage.js";
import { arbitrageSetup } from "../services/arbsetup.js";
import { MAKES_KEY, SUPPORTED_EXCHANGES, makeKey, verifyConnection } from "../services/exchange.js";
import { funds } from "../services/funds.js";
import { isAdmin } from "../services/access.js";
import { PROPOSAL_STATUS, confirmProposal, isLive } from "../services/assisted.js";
import { applyRiskProfile, describeProfile, riskProfile } from "../ml/riskprofile.js";
import { capabilities, describeCapabilities, TRADING_MODES, AUTHORITIES } from "../services/capabilities.js";

/**
 * Venues whose API requires a passphrase alongside key and secret.
 *
 * Kept beside the exchange list rather than inside the UI. OKX always requires one
 * and KuCoin requires it on some account configurations; getting this wrong is an
 * authentication failure at connect time, which is exactly the moment a user is
 * least able to guess why.
 */
const PASSPHRASE_VENUES = new Set(["okx", "kucoin"]);
import {
  allMovers,
  bestPair, listedTicker,
  cache,
  chainVolume,
  cmcQuotes,
  search as searchTokens,
  trending as trendingCrypto,
} from "../services/data.js";
import { marketSnapshot, crossCheck } from "../services/snapshot.js";
import { clientHealth } from "../core/http.js";
import { research } from "../services/research.js";
import { executeOrder, planOrder, liveArbitrageEnabled, liveExitsEnabled, liveTradingEnabled, settleOrder } from "../services/executor.js";
import { TOTAL, planStart, sellStock, startArbitrage, stopArbitrage } from "../services/arbstart.js";
import { resumeArbitrage } from "../services/livearb.js";
import { goOn } from "../services/guard.js";
import { sellEverything } from "../services/sellall.js";
import { manualRefresh, runOnce } from "../services/poller.js";
import { modelInfo } from "../ml/registry.js";
import { paperStats } from "../ml/paper.js";
import { board, loadBoard } from "../ml/scoreboard.js";
import { runAutoExecutor, status as autoexecStatus, readiness as liveReadinessFor } from "../services/autoexec.js";
import { improvementReport, learningProgress } from "../services/improve.js";
import { rateLimit } from "../core/ratelimit.js";
import { priceNow, report as labReport, strategiesOffForAll, watching } from "../services/lab.js";
import { closeOnExchange, heldOnExchange } from "../services/exchangePositions.js";
import { closePosition } from "../services/onchain/trade.js";
import { syncSafety } from "../services/safety.js";
import { costOf } from "../ml/lab/record.js";
import { practiceRecord } from "../services/practice.js";
import { PRACTICE, restartPractice } from "../services/practiceAccount.js";
import { amountProblem, portfolio, tooSmall } from "../services/portfolio.js";
import { newCoins } from "../services/newcoins.js";
import * as aiModel from "../services/aimodel/index.js";
import { withHome } from "../services/homechain.js";
import { MAX_PICKS, WINDOWS, performers, pickProblem, searchListed } from "../services/performers.js";
import { strategyOf } from "../ml/lab/strategies.js";

/**
 * Express 4 does not await async handlers, so a rejected promise never
 * reaches the error middleware and the request hangs until it times out.
 * `ah` forwards rejections so every route fails fast and predictably.
 */
export const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const OFFLINE = "We can't reach the market data right now. Please try again in a moment.";

/** Public router: health, device-session issue, market discovery. */
import { SUPPORTED, convert, fxRates } from "../services/fx.js";
import { cmcStatus } from "../services/cmc.js";

export const publicRouter = Router();

/**
 * Health must answer "is this working", not "is this configured".
 *
 * It previously reported `storage: supabase` whenever a URL and key were
 * *present*, which stayed true through a 401 on every single write. A health
 * endpoint that claims "connected" while the app is silently losing data is
 * worse than one that says nothing, so this performs one cheap authenticated
 * round trip and reports what actually happened.
 *
 * Deliberately async now. A health check that cannot detect its own database
 * being unreachable is not a health check.
 */
publicRouter.get("/health", async (_req, res) => {
  const supabase = await verifySupabase();
  res.json({
    // `ok` reflects reality: a configured-but-rejected database is not a healthy
    // deployment, whatever else is working.
    ok: (supabase.connected || supabase.status === "not_configured") && productionProblems().length === 0,
    mode: config.tradingMode,
    // Which network live orders would hit. Surfaced because "why is it in
    // testnet" is a question a health endpoint should be able to answer rather
    // than something you have to go read config.js to find out.
    network: config.network,
    live_enabled: liveTradingEnabled(),
    live_arbitrage_enabled: liveArbitrageEnabled(),
    // The honest word: "supabase" only once it has actually answered.
    storage: supabase.connected ? "supabase" : "local",
    // True if credentials are set, regardless of whether they work.
    storageConfigured: usingSupabase,
    storageDetail: supabase,
    poll_interval_ms: config.pollIntervalMs,
    model: modelInfo(),
    cache: cache.stats(),
    sources: clientHealth(),
    // Metered-API usage, so a free-tier key can be watched rather than
    // discovered the hard way when it runs out. `mode` says which API is
    // actually answering: "keyed", "keyless" (no key configured),
    // "keyless-key-rejected" (bad key) or "keyless-budget-spent" (allowance
    // used up for this month).
    coinmarketcap: cmcStatus(),
  });
});

/**
 * Uptime ping. Returns immediately with no data and touches no upstream.
 *
 * It exists so an external monitor can tell "the process is up" from "the app is
 * healthy". Deliberately does not call `verifySupabase()` — an uptime probe that
 * waits on a database round trip every 15 seconds adds load and can fail on a
 * transient provider blip, which is not what an uptime monitor should mean.
 */
publicRouter.get("/keepalive", (_req, res) => {
  res.json({ ok: true, at: new Date().toISOString() });
});

/** Metadata about the loaded model: trained, promoted, which version, when. */
publicRouter.get("/model", (_req, res) => {
  res.json(modelInfo());
});

/**
 * Development only: exchange a device id for a 30-day JWT. Real users sign in through Telegram.
 *
 * The client sends its own id back, but the id also arrives as `X-Device-ID`.
 * Preferring the header over the body closes the easy forgery: a script can
 * claim any body it likes, and the header is what every later request will send.
 */
publicRouter.post("/auth/session", (req, res) => {
  if (config.production) return res.status(403).json({ error: TELEGRAM_ONLY });
  const deviceId = req.get("X-Device-ID") || req.body?.deviceId;
  if (!isDeviceId(deviceId)) {
    return res.status(400).json({ error: "a valid device id is required" });
  }
  res.json({ token: issueToken(deviceId), expiresInDays: config.jwtTtlDays });
});

/** Exchange Telegram's signed Mini App launch data for a session. */
publicRouter.post("/auth/telegram", ah(async (req, res) => {
  const user = verifyInitData(req.body?.initData);
  if (!user) return res.status(401).json({ error: "Telegram sign-in could not be verified" });
  const id = telegramIdentity(user.id);
  // The app also opens from the menu button or a link, which sends no /start. A failed save must not lock them out.
  await ensureUser(id).catch((err) => console.error("[auth] user not registered:", err.message));
  res.json({ token: issueToken(id), expiresInDays: config.jwtTtlDays });
}));

/**
 * Wrap a market-data handler so an upstream failure answers a readable message.
 *
 * The app hits rate limits and missing listings constantly — they are normal
 * states, not errors in this server. Passing them to `next()` produced a raw 500,
 * which makes the dashboard look broken when it is merely waiting out a rate
 * limit. `OFFLINE` was written for exactly this and was left orphaned when these
 * routes were deleted.
 *
 * Returns 503 rather than 500: the server is fine, the upstream is not.
 */
const market = (fn) => ah(async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    console.warn(`[market] ${req.path}: ${err.message}`);
    res.status(503).json({ error: OFFLINE });
  }
});
/* ── market data. Every one of these is cached and degrades to null/[] rather
   than throwing, because a rate-limited or absent upstream is a normal state —
   the dashboard showing an empty board is correct, and a 500 is not. ────────── */

publicRouter.get("/markets/trending", market(async (_req, res) => {
  // `trending()` is not declared async but returns `cache.fetch(...)`, a promise.
  // Without the await, `res.json` receives a Promise and serialises it to `{}`.
  res.json((await withHome(await trendingCrypto())) ?? []);
}));

publicRouter.get("/markets/movers", market(async (req, res) => {
  const limit = Math.max(1, Math.min(50, Number(req.query.limit) || 12));
  res.json((await allMovers(limit)) ?? []);
}));

/** Top performers over 24 hours or 7 days, limited to coins the AI can trade. */
publicRouter.get("/markets/performers", market(async (req, res) => {
  const window = String(req.query.window ?? "24h");
  if (!WINDOWS.includes(window)) return res.status(400).json({ error: `window must be one of: ${WINDOWS.join(", ")}` });
  res.json(await performers(window));
}));

/** Coins up to two weeks old, on every chain, that passed the safety check. */
publicRouter.get("/markets/new", market(async (_req, res) => {
  res.json(await newCoins());
}));

/** How many coins the AI is looking at, and which come closest to a purchase. */
publicRouter.get("/markets/watching", market(async (_req, res) => {
  res.json(await watching());
}));

publicRouter.get("/markets/search", market(async (req, res) => {
  const q = String(req.query.q ?? "").trim().slice(0, 100);
  if (!q) return res.json([]);
  const listed = await searchListed(q).catch(() => []);
  const onchain = await searchTokens(q);
  res.json([...listed, ...(onchain ?? [])]);
}));

/** The exchange price for a symbol, or its deepest pool when a chain is named. */
publicRouter.get("/markets/quote", market(async (req, res) => {
  const symbol = String(req.query.symbol ?? "").trim();
  if (!symbol) return res.status(400).json({ error: "symbol is required" });
  const chain = req.query.chain ? String(req.query.chain) : undefined;
  // Without a chain, a pool found by symbol alone may be an impostor.
  const quote = chain ? await bestPair(symbol, chain) : await listedTicker(symbol);
  if (!quote) return res.status(404).json({ error: `no price found for ${symbol}` });
  res.json(chain ? quote : { symbol: symbol.toUpperCase(), ...quote });
}));

/** CoinMarketCap quote, used to cross-check a DEX price rather than trust one. */
publicRouter.get("/markets/quote/cmc", market(async (req, res) => {
  const symbol = String(req.query.symbol ?? "").trim();
  if (!symbol) return res.status(400).json({ error: "symbol is required" });
  const quote = await cmcQuotes(symbol);
  if (!quote) return res.status(404).json({ error: `no CMC quote for ${symbol}` });
  res.json(quote);
}));

/**
 * Per-chain DEX volume, for the volume context the dashboard shows.
 *
 * `chainVolume` fetches one chain, so this route fans out over a small fixed set
 * and drops failures rather than failing the whole response — one dead DefiLlama
 * slug should not empty the panel.
 */
const VOLUME_CHAINS = ["solana", "ethereum", "base", "bsc", "arbitrum", "polygon", "sui"];
publicRouter.get("/markets/chains", market(async (_req, res) => {
  const rows = [];
  for (const c of VOLUME_CHAINS) {
    try {
      const v = await chainVolume(c);
      if (v) rows.push(v);
    } catch {
      // A chain that errors is simply absent from the panel.
    }
  }
  res.json(rows);
}));

/* ── FX ─────────────────────────────────────────────────────────────────────── */

/** All available USD rates. Cached; `null` when the rate provider is down. */
publicRouter.get("/fx", ah(async (_req, res) => {
  // Dollars always work, also while the service with the rates is down.
  res.json((await fxRates().catch(() => null)) ?? { available: false, rates: { USD: 1 }, updated: null, source: "", supported: [] });
}));

/** Convert a USD amount into a currency. Always returns a shape the UI can read. */
publicRouter.get("/fx/convert", ah(async (req, res) => {
  const usd = Number(req.query.usd);
  const currency = String(req.query.currency || "USD").toUpperCase();
  if (!Number.isFinite(usd)) return res.status(400).json({ error: "usd must be a number" });
  if (!SUPPORTED.includes(currency)) {
    return res.json({ value: usd, currency: "USD", rate: 1, available: false, supported: SUPPORTED });
  }
  // `convert` answers with a usable USD fallback when the rate is unavailable,
  // because showing nothing would be worse than showing the original amount.
  res.json((await convert(usd, currency)) ?? { value: usd, currency: "USD", rate: 1, available: false });
}));


/** A coin somebody typed or tapped. Anything else is refused before it reaches a price source or the database. */
function coinProblem(body) {
  const { symbol, ...rest } = body ?? {};
  if (typeof symbol !== "string" || !symbol.trim() || symbol.length > 30) return "symbol required";
  for (const k of ["name", "token_id", "chain", "source", "address", "pair_address", "dex"]) {
    if (rest[k] !== undefined && rest[k] !== null && (typeof rest[k] !== "string" || rest[k].length > 200)) return `${k} is not valid`;
  }
  return null;
}
const perUser = (max) => rateLimit({ max, key: (req) => req.deviceId });
const MAX_FOLLOWED = 100;

/** Device-scoped router (mounted behind requireDevice). */
export const deviceRouter = Router();

// watchlist CRUD
deviceRouter.get("/watchlist", ah(async (req, res) => {
  res.json(await withHome(await listCollection("watchlist", req.deviceId, "created_at.asc")));
}));

deviceRouter.post("/watchlist", perUser(60), ah(async (req, res) => {
  const { symbol, name, token_id, chain, source, address, pair_address, dex, trade } = req.body || {};
  if (trade !== undefined && typeof trade !== "boolean") return res.status(400).json({ error: "trade must be true or false" });
  const wrong = coinProblem(req.body);
  if (wrong) return res.status(400).json({ error: wrong });
  // The same ticker can exist on several chains, so identity is chain + symbol
  // rather than symbol alone.
  const sym = String(symbol).toUpperCase();
  const chainId = chain || null;
  const existing = await listCollection("watchlist", req.deviceId, "created_at.asc");
  const known = existing.find((w) => w.symbol === sym && (w.chain ?? null) === chainId);
  if (trade) {
    if (known && (known.address ?? null) !== (address || null)) return res.status(409).json({ error: `You already follow a different ${sym} on that chain. Stop following it first.` });
    if (existing.filter((w) => w.trade && w !== known).length >= MAX_PICKS) return res.status(400).json({ error: `You can pick up to ${MAX_PICKS} coins. Remove one first.` });
    const problem = await pickProblem({ symbol: sym, chain: chainId, address: address || null });
    if (problem) return res.status(400).json({ error: problem });
  }
  // `trade` says whether the AI may trade a coin already in the list.
  if (known && trade !== undefined) {
    const [row] = await updateWhere("watchlist", { id: known.id, device_id: req.deviceId }, { trade });
    return row ? res.json(row) : res.status(404).json({ error: "That coin is no longer in your list." });
  }
  if (known) {
    return res.status(409).json({ error: "That coin is already in your list." });
  }
  if (existing.length >= MAX_FOLLOWED) return res.status(400).json({ error: `You can follow up to ${MAX_FOLLOWED} coins. Remove one first.` });
  const row = await insertRow("watchlist", {
    device_id: req.deviceId,
    symbol: sym,
    name: name || sym,
    // The contract address is what makes a DEX token unambiguous, and what
    // the DefiLlama price cross-check needs.
    address: address || null,
    pair_address: pair_address || null,
    dex: dex || null,
    token_id: token_id || null,
    chain: chainId,
    source: source || "dexscreener",
    trade: trade === true,
  });
  runOnce(req.deviceId).catch(() => {}); // immediate first tick
  res.status(201).json(row);
}));

deviceRouter.delete("/watchlist/:symbol", ah(async (req, res) => {
  const matcher = { symbol: req.params.symbol.toUpperCase() };
  // If a chain was given, only that specific coin is removed; otherwise the
  // first match for the ticker is, which is what the UI's star button does.
  if (req.query.chain) matcher.chain = req.query.chain;
  const ok = await deleteRow("watchlist", req.deviceId, matcher);
  res.json({ removed: ok });
}));

// manual poll (throttled) — auto-poll runs server-side every 30s regardless
deviceRouter.post("/watchlist/refresh", ah(async (req, res) => {
  const r = manualRefresh(req.deviceId);
  if (r.throttled) {
    return res.status(429).json({
      error: "We just checked. Give it a few seconds and we'll check again.",
      retry_in_ms: r.retry_in_ms,
    });
  }
  res.json({ refreshed: true, tokens: (await r.promise).length });
}));

// research + signals
deviceRouter.post("/research", perUser(20), ah(async (req, res) => {
  const { symbol, chain, address, name } = req.body || {};
  const wrong = coinProblem(req.body);
  if (wrong) return res.status(400).json({ error: wrong });
  // Same snapshot path the poller uses, so a tip asked for on demand is
  // identical to the one that arrives automatically 30 seconds later.
  const snapshot = await marketSnapshot({ symbol, chain, address, name });
  if (!snapshot) return res.status(404).json({ error: "We couldn't find that coin's price." });
  const note = await research(await crossCheck(snapshot));
  await insertRow("research_logs", {
    device_id: req.deviceId, token: note.token.symbol, data_json: note,
    signal: note.prediction.signal, confidence: note.prediction.confidence,
  });
  res.json(note);
}));

deviceRouter.get("/signals", ah(async (req, res) => {
  // Executor decisions share this table; only opinions about coins belong here.
  res.json(await findRows("research_logs", { device_id: req.deviceId }, { limit: 200, range: [["data_json->prediction", "not.is", null]] }));
}));

// The live paper-trading record for this device — how the AI's calls have
// actually performed on real prices since it started watching.
deviceRouter.get("/paper", ah(async (req, res) => {
  res.json({ model: modelInfo(), ...(await paperStats(req.deviceId)) });
}));


// How the models are progressing: the champion in use, the challengers being
// evaluated against it, and what the last improvement cycle actually did.
//
// This is deliberately public and read-only. Showing users the real ranking —
// including that a candidate was rejected — is the honest way to present a
// system that retrains itself.
publicRouter.get("/improvement", ah(async (_req, res) => {
  res.json({ model: modelInfo(), ...(await improvementReport()) });
}));

/**
 * Is the learning loop actually working?
 *
 * The improvement report says what the models are; this says whether the loop
 * that produces them is alive. The distinction matters when the app runs
 * unattended for a week: a dashboard can look healthy while the poller has
 * silently stopped, and nothing would be learned at all.
 *
 * The four numbers that answer that question:
 *   - daysObserved   how long this deployment has been accumulating evidence
 *   - settledCalls   rows the retrainer can actually learn from
 *   - openCalls      predictions still in flight
 *   - cycles         improvement cycles run, and whether they did anything
 *
 * `onTrack` is deliberately conservative: it requires real elapsed days *and*
 * enough settled calls to retrain on. Anything less is not yet evidence that
 * the loop works, however healthy the individual counters look.
 */
publicRouter.get("/improvement/progress", ah(async (_req, res) => {
  res.json(await learningProgress());
}));

/**
 * The model scoreboard — every model's live record, ranked.
 *
 * Separate from `/api/improvement`, which describes the champion/challenger
 * registry. Those models share one feature space and are compared on the same
 * calls; the board covers models that do not (the ensemble forecasts price
 * paths and emits no features), so it can only rank them on outcomes.
 *
 * `edge` is the number to read: Brier against a coin flip, signed. A negative
 * edge means the model is worse than guessing, and it stays off the trading
 * path no matter how confident its calls look.
 */
publicRouter.get("/models/board", ah(async (_req, res) => {
  await loadBoard();
  res.json(board());
}));

/**
 * The auto-executor and live-trading readiness.
 *
 * These live on the authenticated router, not the public one, because both act
 * on behalf of a specific device: the sweep trades that device's watchlist
 * under that device's settings, and readiness is that device's checklist. The
 * read-only chain status is public, since it describes the app's configuration
 * rather than anyone's account.
 */
publicRouter.get("/autoexec", (_req, res) => {
  res.json(autoexecStatus());
});

/** Copy any fresh picks into this account now, instead of at the next pass. */
deviceRouter.post("/autoexec/run", rateLimit({ max: 5, key: (req) => req.deviceId }), ah(async (req, res) => {
  res.json(await runAutoExecutor(req.deviceId));
}));

/** The strategies, their records, and this user's own practice results. */
deviceRouter.get("/strategies", ah(async (req, res) => {
  const [lab, practice, settings, paused] = await Promise.all([labReport(), practiceRecord(req.deviceId), getSettings(req.deviceId), strategiesOffForAll()]);
  const off = Array.isArray(settings?.strategies_off) ? settings.strategies_off : [];
  res.json({ ...lab, strategies: lab.strategies.map((s) => ({ ...s, on: !off.includes(s.id), paused: paused.includes(s.id) })), practice, autopilot: settings?.autopilot !== false, only_my_coins: settings?.only_my_coins === true,
    real_arbitrage: arbitrageChoice(settings) });
}));

/** Turn one strategy on or off for this user. */
deviceRouter.put("/strategies/:id", ah(async (req, res) => {
  if (!strategyOf(req.params.id)) return res.status(404).json({ error: "no such strategy" });
  if (typeof req.body?.on !== "boolean") return res.status(400).json({ error: "on must be true or false" });
  await editSettings(req.deviceId, (s) => {
    const off = new Set(Array.isArray(s.strategies_off) ? s.strategies_off : []);
    if (req.body.on) off.delete(req.params.id);
    else off.add(req.params.id);
    return { ...s, strategies_off: [...off] };
  });
  res.json({ id: req.params.id, on: req.body.on });
}));

/** Which introductions this user has finished. */
deviceRouter.get("/progress", ah(async (req, res) => {
  res.json(await getProgress(req.deviceId));
}));

deviceRouter.put("/progress", ah(async (req, res) => {
  res.json(await setProgress(req.deviceId, req.body));
}));

/** `open` for the whole app, `on` for this person, `live` when they trade real money without being asked. */
const arbitrageChoice = (s) => ({ open: liveArbitrageEnabled(), on: s?.real_arbitrage === true, live: s?.trading_mode === "live" && s?.trade_authority === "auto", stopped: s?.real_arbitrage_stopped ?? null });

deviceRouter.get("/live/readiness", ah(async (req, res) => {
  const [ready, settings] = await Promise.all([liveReadinessFor(req.deviceId), getSettings(req.deviceId)]);
  res.json({ ...ready, open: liveTradingEnabled(), real_arbitrage: arbitrageChoice(settings) });
}));

// trades (paper by default)
deviceRouter.get("/trades", ah(async (req, res) => {
  const [recent, ...open] = await Promise.all([
    listCollection("orders", req.deviceId, "created_at.desc"),
    // One answer holds the newest 1000. An older trade that is still open must be there too.
    ...["filled_paper", "filled_live", "submitted_live", "closing"].map((status) => findRows("orders", { device_id: req.deviceId, status }, { limit: 500 })),
  ]);
  res.json([...new Map([...recent, ...open.flat()].map((o) => [o.id, o])).values()]);
}));

/** The balance in use, practice or real, and what every open trade is worth now. */
deviceRouter.get("/portfolio", ah(async (req, res) => {
  res.json(await portfolio(req.deviceId));
}));

/** Start practice again with a balance the person chose. */
deviceRouter.put("/practice", perUser(5), ah(async (req, res) => {
  const start = req.body?.start_usd;
  if (typeof start !== "number" || !(start >= PRACTICE.min && start <= PRACTICE.max)) {
    return res.status(400).json({ error: `Choose an amount from $${PRACTICE.min} to $${PRACTICE.max.toLocaleString("en-US")}.` });
  }
  const problem = await restartPractice(req.deviceId, Math.round(start * 100) / 100);
  if (problem) return res.status(503).json({ error: problem });
  res.json(await portfolio(req.deviceId));
}));

/** End one open trade now, practice or real, at the user's request. */
deviceRouter.post("/trades/:id/close", rateLimit({ max: 10, key: (req) => req.deviceId }), ah(async (req, res) => {
  const [o] = await findRows("orders", { id: req.params.id, device_id: req.deviceId }, { limit: 1 });
  if (!o) return res.status(404).json({ error: "That trade was not found." });
  const closed = () => res.status(409).json({ error: "This trade is already closed or being sold." });
  if (o.status !== "filled_paper" && o.status !== "filled_live") return closed();
  if (o.mode === "live") {
    if (!liveExitsEnabled()) return res.status(409).json({ error: "Real money is switched off for the whole app. You can still sell on the exchange or move your coins out." });
    const safety = await syncSafety();
    if (!safety.ok || safety.exitsHalted) return res.status(409).json({ error: "Trading is paused for everyone right now. You can still sell on the exchange or move your coins out." });
    if (o.venue === "dex") {
      const done = await closePosition(o, "you chose to sell");
      return done ? res.json(done) : closed();
    }
  }
  const price = await priceNow(o).catch(() => null) ?? (o.venue !== "cex" ? null : (await marketSnapshot({ symbol: o.symbol }).catch(() => null))?.price_usd);
  if (!price) return res.status(503).json({ error: "We can't get a price for this coin right now. Please try again in a moment." });
  if (o.mode === "live") {
    const done = await closeOnExchange(o, price, "you chose to sell");
    return done ? res.json(done) : closed();
  }
  if (!(await settleOrder(o, price, { why: "you chose to sell", cost: costOf(o.venue) }))) return closed();
  res.json((await findRows("orders", { id: o.id }, { limit: 1 }))[0]);
}));

deviceRouter.post("/trades/execute", perUser(10), ah(async (req, res) => {
  const { symbol, signal, chain, address, amount_usd: amount, mode } = req.body || {};
  const wrong = coinProblem(req.body);
  if (wrong) return res.status(400).json({ error: wrong });
  // Checked exactly: anything that was not LONG used to be treated as a sale.
  if (signal !== "LONG" && signal !== "SHORT") return res.status(400).json({ error: "signal must be LONG or SHORT" });
  if (amount !== undefined && signal === "LONG" && tooSmall(amount)) return res.status(400).json({ error: tooSmall(amount) });
  const snapshot = await marketSnapshot({ symbol, chain, address: typeof address === "string" && address ? address : undefined });
  if (!snapshot?.price_usd) return res.status(404).json({ error: "We couldn't find that coin's price." });
  const settings = (await getSettings(req.deviceId)) || {};
  // The screen says which money it is about to use. If that changed on another
  // device, a practice tap must not become a real order.
  const using = settings.trading_mode === "live" ? "live" : "paper";
  if (mode !== undefined && mode !== using) {
    return res.status(409).json({ error: `You are using ${using === "live" ? "real" : "practice"} money now, so nothing was placed. Reopen the app and try again.` });
  }
  if (amount !== undefined && signal === "LONG") {
    const bad = await amountProblem(req.deviceId, settings, amount, snapshot.source === "dexscreener" ? "dex" : "cex");
    if (bad) return res.status(400).json({ error: bad });
  }
  const plan = planOrder(
    snapshot,
    {
      signal,
      confidence: 1,
      target_price: null,
      stop_price: null,
      reason: "You placed this trade yourself",
      model: "placed-by-you",
      basis: "manual",
    },
    { ...settings, trading_mode: using },
  );
  if (!plan) return res.status(400).json({ error: "There's nothing to trade right now." });
  if (amount !== undefined && signal === "LONG") Object.assign(plan, { notional_usd: amount, qty: Number((amount / plan.limit_price).toFixed(8)) });
  const order = await executeOrder(req.deviceId, plan, { confirmedByUser: true });
  res.status(201).json(order);
}));

// settings / credentials (encrypted at rest, secrets never echoed back)
deviceRouter.get("/settings", ah(async (req, res) => {
  res.json(maskSettings(await getSettings(req.deviceId)));
}));

deviceRouter.put("/settings", ah(async (req, res) => {
  const incoming = req.body || {};
  const problem = settingsProblem(incoming);
  if (problem) return res.status(400).json({ error: problem });
  const current = (await getSettings(req.deviceId)) || {};
  if (incoming.real_arbitrage === true) {
    if (!liveArbitrageEnabled()) return res.status(409).json({ error: "Arbitrage with real money is not open in this app yet. It uses practice money." });
    if (!current.arb) return res.status(409).json({ error: "Tap Start under Price gaps between exchanges. Beast first shows which coin it would buy." });
    await resumeArbitrage(req.deviceId);
  }
  // `trading_mode` is deliberately NOT in this whitelist. It used to be, which
  // meant `PUT /settings {trading_mode: "live"}` wrote the mode straight to
  // storage and skipped `liveReadiness()` entirely — the one-way, hard-to-undo
  // decision that `setTradingMode()` exists to guard was reachable by one
  // unguarded write. A confirmation dialog in the UI does not close that hole,
  // because the endpoint is the trust boundary and any client can call it
  // directly. The dedicated route below is now the only way to go live.
  // A request that *tried* to switch modes gets a 409 pointing at the guarded
  // path, rather than silently ignoring the intent and reporting success.
  if (incoming.trading_mode !== undefined && incoming.trading_mode !== current.trading_mode) {
    return res.status(409).json({
      error: "trading_mode cannot be changed via settings",
      hint: "POST /api/devices/:id/trading-mode with { mode, confirm: true } instead",
      current: current.trading_mode ?? "paper",
    });
  }

  /**
   * Venue credentials, stored per-exchange under `exchanges[id]`.
   *
   * This used to be a flat whitelist of `binance_api_key` / `coinbase_api_key`
   * fields, which was a silent, total failure: `readCredentials()` has always read
   * `settings.exchanges[exchangeId]`, so every key typed into the UI was written to
   * a field nobody read and never reached an exchange. The UI showed a saved key,
   * and no order could ever have been placed with it. Any user who connected a
   * venue through Settings had a connected-looking UI and a trading app that could
   * not trade.
   *
   * Accepting a venue-keyed object instead of a per-venue field list is what makes
   * "connect whichever exchanges you like" possible at all: one shape covers every
   * venue `SUPPORTED_EXCHANGES` names, present and future, without a code change
   * per exchange.
   *
   * Merged field-by-field rather than replaced, so saving one venue's key does not
   * wipe another's. A field sent as `null` or an empty string is treated as absent
   * — never as "delete this venue", because a masked round trip (the API returns
   * `"••••saved"`) would otherwise wipe every key on any unrelated settings save.
   */
  const incomingExchanges = incoming.exchanges;
  const saved = await editSettings(req.deviceId, (now) => {
    const next = { ...now };
    for (const k of Object.keys(SETTING_RULES)) if (incoming[k] !== undefined) next[k] = incoming[k];
    if (incoming.real_arbitrage === true) delete next.real_arbitrage_stopped;
    if (incoming.max_order_usd !== undefined) {
      // Their own ceiling. The risk slider can go below it but never above.
      next.own_max_order_usd = incoming.max_order_usd;
      if (Number.isFinite(next.risk_level)) next.max_order_usd = Math.min(incoming.max_order_usd, riskProfile(next.risk_level).maxOrderUsd);
    }
    if (incomingExchanges) {
      const existing = { ...(now.exchanges ?? {}) };
      for (const [id, creds] of Object.entries(incomingExchanges)) {
        if (!creds || typeof creds !== "object") continue;
        const prev = existing[id] ?? {};
        const clean = (v) => (typeof v === "string" && v && !v.startsWith("•") ? encryptSecret(v, req.deviceId) : undefined);
        // The app may have made the secret half itself, and then only the key's name is typed.
        const made = creds.made === true ? now.exchange_keys?.[id] : undefined;
        const merged = {
          ...prev,
          apiKey: clean(creds.apiKey) ?? prev.apiKey,
          apiSecret: made ?? clean(creds.apiSecret) ?? prev.apiSecret,
          // OKX and some KuCoin configurations require a passphrase; Binance and
          // Coinbase reject one. Sent only when provided, never invented.
          passphrase: clean(creds.passphrase) ?? prev.passphrase,
        };
        // Only persist a venue that is actually usable. A half-filled form should
        // not leave a row that `liveReadiness()` counts as "connected".
        if (merged.apiKey && merged.apiSecret) existing[id] = merged;
        if (made) next.exchange_keys = { ...next.exchange_keys, [id]: undefined };
      }
      next.exchanges = existing;
      // The first exchange connected is the one to trade on until they pick another.
      if (!next.exchanges[next.exchange_id]) next.exchange_id = Object.keys(existing)[0] ?? next.exchange_id;
    }
    return next;
  });
  res.json(maskSettings(saved));
}));

/** Does the exchange accept the saved key, and could it move money out? */
deviceRouter.post("/exchanges/:id/check", perUser(6), ah(async (req, res) => {
  const { id } = req.params;
  if (!SUPPORTED_EXCHANGES.some((e) => e.id === id)) return res.status(404).json({ error: "that exchange is not supported" });
  const { ok, reason = null, can_withdraw = null, can_trade = null } = await verifyConnection(req.deviceId, id);
  res.json({ ok, reason, can_withdraw, can_trade });
}));

/** Start a key whose secret half never leaves this server. Gives back the half to paste into the exchange. */
deviceRouter.post("/exchanges/:id/new-key", perUser(6), ah(async (req, res) => {
  const { id } = req.params;
  if (!MAKES_KEY.includes(id)) return res.status(404).json({ error: "that exchange makes its own keys" });
  res.json(await makeKey(req.deviceId, id));
}));

/** Every account the person connected, added up, whichever money they trade with. */
deviceRouter.get("/funds", perUser(30), ah(async (req, res) => {
  const { free: _inside, ...shown } = await funds(req.deviceId, (await getSettings(req.deviceId)) ?? {}, { fresh: req.query.fresh === "1", priceOf: priceNow });
  res.json(shown);
}));

deviceRouter.get("/arbitrage/setup", perUser(30), ah(async (req, res) => res.json({ ...(await arbitrageSetup(req.deviceId)), total: TOTAL })));
/** Shows the coin, the amount and the exchanges. Nothing is bought. */
deviceRouter.get("/arbitrage/plan", perUser(20), ah(async (req, res) => res.json(await planStart(req.deviceId, Number(req.query.total)))));
deviceRouter.post("/arbitrage/start", perUser(6), ah(async (req, res) => {
  const { total_usd, agreed } = req.body ?? {};
  const { status = 200, ...body } = await startArbitrage(req.deviceId, { total_usd, agreed });
  res.status(status).json(body);
}));
/** Stopping is always allowed. `sell` also turns the coins Beast bought back into dollars. */
deviceRouter.post("/arbitrage/stop", perUser(6), ah(async (req, res) => {
  if (req.body?.sell !== true) {
    await stopArbitrage(req.deviceId);
    return res.json({ stopped: true });
  }
  const blocked = await sellingBlocked();
  if (blocked) return res.status(409).json({ error: blocked });
  res.json({ stopped: true, ...(await sellStock(req.deviceId)) });
}));

const sellingBlocked = async () => {
  if (!liveExitsEnabled()) return "Real money is switched off for the whole app, so nothing can be sold from here. You can still move your money out yourself.";
  const safety = await syncSafety();
  return !safety.ok || safety.exitsHalted ? "Trading is paused for everyone right now. You can still move your money out yourself." : null;
};
/** Stop buying and turn every coin Beast bought with real money back into dollars. */
deviceRouter.post("/sell-everything", perUser(3), ah(async (req, res) => {
  if (req.body?.confirm !== true) return res.status(400).json({ error: "Selling everything has to be confirmed." });
  const blocked = await sellingBlocked();
  if (blocked) return res.status(409).json({ error: blocked });
  res.json(await sellEverything(req.deviceId));
}));
/** They saw what was lost and want Beast to buy again. */
deviceRouter.post("/go-on", ah(async (req, res) => {
  if (req.body?.confirm !== true) return res.status(400).json({ error: "This has to be confirmed." });
  await goOn(req.deviceId);
  res.json({ ok: true });
}));

/** Forget an exchange's keys. Coins bought there stay on the exchange, but the app can no longer sell them. */
deviceRouter.delete("/exchanges/:id", ah(async (req, res) => {
  const held = (await heldOnExchange(req.deviceId)).filter((o) => o.exchange_id === req.params.id);
  const saved = await editSettings(req.deviceId, (s) => {
    const { [req.params.id]: _gone, ...exchanges } = s.exchanges ?? {};
    return { ...s, exchanges, exchange_id: s.exchange_id === req.params.id ? (Object.keys(exchanges)[0] ?? null) : s.exchange_id };
  });
  res.json({ settings: maskSettings(saved), open_positions: held.length });
}));

/* The person's own AI model. The key goes in once and never comes back out. */
deviceRouter.get("/ai-model", ah(async (req, res) => res.json(await aiModel.current(req.deviceId))));
deviceRouter.post("/ai-model", perUser(8), ah(async (req, res) => res.status(201).json(await aiModel.connect(req.deviceId, req.body))));
deviceRouter.post("/ai-model/test", perUser(20), ah(async (req, res) => res.json(await aiModel.test(req.deviceId, String(req.body?.model ?? "")))));
deviceRouter.put("/ai-model", ah(async (req, res) => res.json(await aiModel.choose(req.deviceId, String(req.body?.model ?? "")))));
deviceRouter.delete("/ai-model", ah(async (req, res) => res.json(await aiModel.disconnect(req.deviceId))));

/**
 * The risk slider. One control, three sectors.
 *
 * Returns the resolved profile alongside the new settings so the UI can render
 * the consequences immediately — every number the user is agreeing to — without a
 * second round trip and without the UI having to reimplement the mapping.
 */
deviceRouter.get("/risk", ah(async (req, res) => {
  const settings = (await getSettings(req.deviceId)) ?? {};
  const profile = riskProfile(Number.isFinite(settings.risk_level) ? settings.risk_level : 50);
  res.json({ profile, settings: maskSettings(settings), description: describeProfile(profile), chosen: Number.isFinite(settings.risk_level) });
}));

deviceRouter.put("/risk", ah(async (req, res) => {
  const position = Number(req.body?.position);
  if (!Number.isFinite(position)) return res.status(400).json({ error: "position must be a number" });
  const { profile, settings } = await applyRiskProfile(req.deviceId, position);
  res.json({ profile, settings: maskSettings(settings), description: describeProfile(profile) });
}));

/**
 * What the app is currently allowed to do, resolved from its settings.
 *
 * The UI needs this on load to render an accurate description without
 * reimplementing the resolution rules — and reimplementing them is how a client
 * ends up telling a user "you are in autonomous mode" for a combination the server
 * refuses to act on.
 */
deviceRouter.get("/capabilities", ah(async (req, res) => {
  const settings = (await getSettings(req.deviceId).catch(() => null)) ?? {};
  const caps = capabilities(settings);
  res.json({
    ...caps,
    description: describeCapabilities(caps),
    admin: isAdmin(req.deviceId),
    options: { trading_modes: TRADING_MODES, authorities: AUTHORITIES },
  });
}));
/**
 * Venues available to connect, so the UI never hardcodes a list.
 *
 * `needsPassphrase` is declared here rather than inferred in the UI because it is
 * a property of the venue's API, and the UI cannot know it. OKX always requires
 * one; KuCoin requires it on some account configurations. Sending an unnecessary
 * passphrase is harmless, omitting a required one is an auth failure, so the UI
 * must be told rather than guess.
 */
publicRouter.get("/exchanges", (_req, res) => {
  res.json({
    exchanges: SUPPORTED_EXCHANGES.map((e) => ({ ...e, needsPassphrase: PASSPHRASE_VENUES.has(e.id), makesKey: MAKES_KEY.includes(e.id), arbitrage: ARB_EXCHANGES.includes(e.id) })),
    default: config.exchangeId,
  });
});

/**
 * Trades waiting for the user to confirm.
 *
 * Only live proposals by default. Expired and decided rows are excluded because
 * the common failure of a notification surface is showing a pile of stale
 * prompts, which trains the user to dismiss without reading — the exact habit
 * that makes assisted mode unsafe.
 */
deviceRouter.get("/proposals", ah(async (req, res) => {
  const all = req.query.all === "true";
  const rows = (await findRows("proposals", { device_id: req.deviceId, ...(all ? {} : { status: PROPOSAL_STATUS.PENDING }) }, { limit: 200 }))
    .map((p) => ({ ...p, mode: p.plan?.mode === "paper" ? "paper" : "live" }));
  const caps = capabilities((await getSettings(req.deviceId)) ?? {});
  // Only trades for the money in use can be confirmed.
  res.json({ proposals: rows.filter((p) => all || (isLive(p) && p.mode === caps.trading_mode)), mode: describeCapabilities(caps), asks: caps.asksFirst });
}));

/**
 * Decline a proposal.
 *
 * A first-class, recorded outcome — not a delete. Which signals a user declines
 * is genuine evidence about whether the app is proposing sensible things, and it
 * is only available if the decline is stored.
 */
deviceRouter.post("/proposals/:id/decline", ah(async (req, res) => {
  const mine = { id: req.params.id, device_id: req.deviceId };
  // Only a waiting trade can be declined, so this can never overwrite one that was just confirmed.
  const [done] = await updateWhere("proposals", { ...mine, status: PROPOSAL_STATUS.PENDING }, { status: PROPOSAL_STATUS.DECLINED, decided_at: new Date().toISOString(), note: "declined by user" });
  if (done) return res.json({ ok: true });
  const [proposal] = await findRows("proposals", mine, { limit: 1 });
  if (!proposal) return res.status(404).json({ error: "no such proposal" });
  res.status(409).json({ error: "This trade was already decided.", status: proposal.status });
}));

/** Place exactly the trade that was proposed, after a fresh price check. */
deviceRouter.post("/proposals/:id/confirm", ah(async (req, res) => {
  const { status = 200, ...body } = await confirmProposal(req.deviceId, req.params.id);
  res.status(status).json(body);
}));

/**
 * The only route that may switch a device to live trading.
 *
 * Three things are required together, and each covers a different failure:
 *
 *   1. `mode: "live"` — the intent.
 *   2. `confirm: true` — the human acknowledgement. Enforced server-side so the
 *      confirmation cannot be bypassed by a client that renders no dialog, and
 *      so it is recorded in the request rather than assumed.
 *   3. Every `liveReadiness()` check passing — model promoted, breaker closed,
 *      an exchange or Beast wallet connected, risk limits set.
 *
 * Failure returns the full check list rather than a bare false, so the UI can
 * show what is missing instead of "could not go live".
 */
deviceRouter.post("/trading-mode", ah(async (req, res) => {
  const { mode, confirm } = req.body || {};
  if (mode === "live" && confirm !== true) {
    return res.status(400).json({
      error: "confirmation required",
      hint: "switching to live places real orders with real money; resend with { mode: 'live', confirm: true }",
    });
  }
  const result = await setTradingMode(req.deviceId, mode);
  if (!result.ok) return res.status(409).json(result);
  await editSettings(req.deviceId, (s) => ({ ...s, trading_mode: mode }));
  res.json(result);
}));

/** What each plain setting may hold. Anything else is refused, not stored. */
const between = (lo, hi) => [(v) => typeof v === "number" && v >= lo && v <= hi, `must be a number from ${lo} to ${hi}`];
const SETTING_RULES = {
  autopilot: [(v) => typeof v === "boolean", "must be true or false"],
  only_my_coins: [(v) => typeof v === "boolean", "must be true or false"],
  real_arbitrage: [(v) => typeof v === "boolean", "must be true or false"],
  poll_interval_ms: between(10_000, 86_400_000),
  max_order_usd: between(1, config.maxOrderUsd),
  auto_trade_min_confidence: between(0, 1),
  exchange_id: [(v) => v === "" || SUPPORTED_EXCHANGES.some((e) => e.id === v), "is not an exchange we support"],
  practice_authority: [(v) => AUTHORITIES.includes(v), `must be one of: ${AUTHORITIES.join(", ")}`],
  trade_authority: [(v) => AUTHORITIES.includes(v), `must be one of: ${AUTHORITIES.join(", ")}`],
  currency: [(v) => typeof v === "string" && /^[A-Z]{3}$/.test(v), "must be a three-letter code"],
};

function settingsProblem(input) {
  for (const [k, [ok, rule]] of Object.entries(SETTING_RULES)) if (input[k] !== undefined && !ok(input[k])) return `${k} ${rule}`;
  const x = input.exchanges;
  if (x === undefined || x === null) return null;
  if (typeof x !== "object" || Array.isArray(x)) return "exchanges must be an object";
  for (const [id, creds] of Object.entries(x)) {
    if (!SUPPORTED_EXCHANGES.some((e) => e.id === id)) return "that exchange is not supported";
    for (const v of Object.values(creds ?? {})) if (typeof v === "string" && v.length > 5000) return "that key is too long";
  }
  return null;
}

function maskSettings(s) {
  if (!s) return {};
  const out = { ...s };
  for (const k of Object.keys(out)) {
    if (k.endsWith("_api_key") || k.endsWith("_api_secret")) out[k] = out[k] ? "••••saved" : null;
  }
    // Venue-keyed credentials. Masked by shape rather than by field name, so a new
    // venue needs no change here and no new secret can appear unmasked.
    // `has*` booleans let the UI show which venues are connected without
    // revealing anything: a client can render "connected" but can never read
    // the value back.
    if (out.exchanges && typeof out.exchanges === "object") {
      const masked = {};
      for (const [id, creds] of Object.entries(out.exchanges)) {
        if (!creds || typeof creds !== "object") continue;
        masked[id] = {
          hasKey: Boolean(creds.apiKey),
          hasSecret: Boolean(creds.apiSecret),
          hasPassphrase: Boolean(creds.passphrase),
        };
      }
      out.exchanges = masked;
    }
    // Shown by its own route, which names every field it gives out.
    delete out.ai_model;
    delete out.exchange_keys;
    delete out.wallet_policies;
  return out;
}

