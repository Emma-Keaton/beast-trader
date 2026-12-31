import { config } from "../config.js";
import { devicesWithWatchlist, findRows, insertRow, listCollection } from "../store.js";
import { research } from "./research.js";
import { livePrice, marketSnapshot } from "./snapshot.js";
import { openCall, settleMatured } from "../ml/paper.js";
import { recordSignal } from "../ml/scoreboard.js";
import { forecastEnsemble } from "./predict.js";

/**
 * Watchlist auto-poller.
 * - Runs every config.pollIntervalMs (default 30s — comfortably inside
 *   CoinGecko free (~30 req/min, batched) and DexScreener limits).
 * - Manual refresh endpoint reuses runOnce() but is throttled to
 *   config.refreshThrottleMs (default 15s) per device.
 * - Each tick per watchlist item: snapshot -> research note -> paper record.
 *   Trades are placed by the strategy lab and autoexec.js, not here.
 */

const lastManual = new Map(); // deviceId -> ts
const latest = new Map(); // `${deviceId}:${symbol}` -> { snapshot, note, at }

export function isSnappy(symbol, deviceId) {
  return latest.get(`${deviceId}:${symbol}`) || null;
}

/** A note is worth keeping when the opinion changed, or as an hourly record. */
const NOTE_EVERY_MS = 3600_000;
/** One open call per coin and direction. Repeating it every tick would count one opinion many times. */
const CALL_EVERY_MS = 24 * 3600_000;

export async function runOnce(deviceId) {
  const watchlist = await listCollection("watchlist", deviceId, "created_at.asc");
  const results = [];
  if (!watchlist.length) return results;
  await settleMatured(deviceId, livePrice).catch(() => {});
  const calls = await findRows("paper_calls", { device_id: deviceId, status: "open" }, { limit: 200 }).catch(() => []);
  for (const item of watchlist) {
    try {
      const snapshot = await marketSnapshot(item);
      if (!snapshot || snapshot.price_usd == null) continue;
      const note = await research(snapshot);
      const { signal, confidence } = note.prediction;
      const [last] = await findRows("research_logs", { device_id: deviceId, token: snapshot.symbol }, { limit: 1 });
      if (!last || last.signal !== signal || Date.now() - Date.parse(last.created_at) > NOTE_EVERY_MS) {
        await insertRow("research_logs", { device_id: deviceId, token: snapshot.symbol, data_json: note, signal, confidence });
      }
      latest.set(`${deviceId}:${snapshot.symbol}`, { snapshot, note, at: Date.now() });
      const repeat = calls.some((c) => c.symbol === snapshot.symbol && c.side === signal && Date.now() - Date.parse(c.opened_at) < CALL_EVERY_MS);
      // Rehearsal: record the call now, settle it later against real prices.
      const call = repeat ? null : await openCall(deviceId, snapshot, note.prediction).catch(() => null);
      // Every model's opinion is recorded against the same call, so the board
      // ranks them on identical outcomes rather than on separate backtests.
      if (call) await recordEveryModel(deviceId, snapshot, note.prediction, call).catch(() => {});
      results.push({ symbol: snapshot.symbol, note });
    } catch (err) {
      console.warn(`[poller] ${deviceId}/${item.symbol}:`, err.message);
    }
    await new Promise((r) => setTimeout(r, 250)); // gentle pacing between items
  }
  return results;
}

/**
 * Record every model's opinion on this snapshot against one shared call.
 *
 * The point of a scoreboard is that models are compared on *identical* outcomes.
 * So all of them are attached to the same `callId`, and when that call settles,
 * each is scored against the same realised price. Comparing models on separate
 * backtests would be comparing them on different data, which proves nothing.
 */
async function recordEveryModel(deviceId, snapshot, prediction, call) {
  const callId = call?.id ?? null;
  const symbol = snapshot.symbol;

  if (prediction && Number.isFinite(prediction.probability)) {
    await recordSignal(prediction.model ?? "primary", {
      callId,
      symbol,
      probUp: prediction.probability,
    });
  }

  const f = forecastEnsemble(snapshot);
  if (f?.ok) {
    await recordSignal("ensemble", { callId, symbol, probUp: f.probUp });
  }
}

export function manualRefresh(deviceId) {
  const now = Date.now();
  const prev = lastManual.get(deviceId) || 0;
  if (now - prev < config.refreshThrottleMs) {
    return { throttled: true, retry_in_ms: config.refreshThrottleMs - (now - prev) };
  }
  lastManual.set(deviceId, now);
  return { throttled: false, promise: runOnce(deviceId) };
}

/**
 * Timers for a long-running host. Vercel runs the same jobs from
 * `/api/cron/*` instead. The import is deferred because jobs.js uses runOnce.
 */
function startJobLoops() {
  const every = (name, ms) => {
    const run = async () => {
      try {
        const { runJob } = await import("./jobs.js");
        await runJob(name);
      } catch (err) {
        // A collection failure must never stop pricing and predictions.
        console.warn(`[${name}] failed:`, err.message);
      }
    };
    setInterval(run, ms).unref?.();
    run();
  };
  every("dex", Math.max(config.dexWatchIntervalMs, 5 * 60_000));
  every("flow", 60_000);
  every("signals", 60_000);
  every("positions", 60_000);
  every("autoexec", config.autoExecIntervalMs);
  every("improve", config.improveIntervalMs);
}

export function startPoller() {
  const timer = setInterval(async () => {
    try {
      const devices = await devicesWithWatchlist();
      for (const d of devices) await runOnce(d);
    } catch (err) {
      console.warn("[poller] tick failed:", err.message);
    }
  }, config.pollIntervalMs);
  timer.unref?.();
  startJobLoops();
  return timer;
}
