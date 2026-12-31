/** Scheduled work, callable from a timer (long-running host) or a request (Vercel). */
import { activeDevices, devicesWithWatchlist, loadState, saveState, insertNew, updateWhere } from "../store.js";
import { runOnce } from "./poller.js";
import { runAutoExecutor } from "./autoexec.js";
import { collectFlow } from "./marketflow.js";
import { pollSources } from "./signals/sources.js";
import { notifyMovements, notifySignal, sendDailySummaries, setupBot } from "./telegram.js";
import { persistBreakers, syncSafety } from "./safety.js";
import { warmExchange } from "./exchange.js";
import { loadBoard, saveBoard } from "../ml/scoreboard.js";
import { liveTradingEnabled } from "./executor.js";
import { managePositions } from "./onchain/trade.js";
import { manageExchangePositions } from "./exchangePositions.js";
import { closePractice } from "./practice.js";
import { freshPicks, learn, scan, settle } from "./lab.js";
import { judgeTips } from "./signals/hindsight.js";

/** Work through devices a few at a time, stopping before the host's time limit. */
async function eachDevice(fn, { budgetMs = 240_000, width = 4, devices = devicesWithWatchlist } = {}) {
  const queue = await devices();
  const deadline = Date.now() + budgetMs;
  const out = { devices: queue.length, done: 0, failed: 0 };
  await Promise.all(
    Array.from({ length: width }, async () => {
      while (queue.length && Date.now() < deadline) {
        const d = queue.shift();
        try {
          await fn(d);
          out.done++;
        } catch (err) {
          out.failed++;
          console.warn("[jobs] device failed:", err.message);
        }
      }
    }),
  );
  return out;
}

async function flow(feeds) {
  const { fresh, stored, errors } = await collectFlow(feeds);
  const alerted = await notifyMovements(fresh).catch((err) => (console.warn("[flow] alerts failed:", err.message), 0));
  return { stored, alerted, errors };
}

export const JOBS = {
  poll: async () => {
    await Promise.all([syncSafety(), loadBoard()]);
    const r = await eachDevice(runOnce);
    await saveBoard();
    await persistBreakers();
    return r;
  },
  signals: async () => {
    if (liveTradingEnabled()) await warmExchange().catch((err) => console.warn("[jobs] exchange warm-up failed:", err.message));
    return pollSources({ onResult: notifySignal });
  },
  flow: () => flow(["cex", "okx", "coinbase", "gate", "futures", "ethereum", "solana"]),
  dex: () => flow(["dex"]),
  daily: sendDailySummaries,
  /** Sells at the stop, target or time limit: practice, on-chain and exchange. */
  positions: async () => {
    const names = ["lab", "practice", "onchain", "exchange"];
    const parts = await Promise.allSettled([settle(), closePractice(), managePositions(), manageExchangePositions()]);
    parts.forEach((p, i) => p.status === "rejected" && console.error(`[positions] ${names[i]} failed:`, p.reason?.message));
    return Object.fromEntries(parts.map((p, i) => [names[i], p.status === "fulfilled" ? p.value : { error: true }]));
  },
  /** Run once after deploying, and again if either address changes. */
  "telegram-setup": setupBot,
  /** Finds trades once for everyone, then copies them into each account. */
  autoexec: async () => {
    await syncSafety();
    const opened = await scan();
    const picks = await freshPicks();
    const r = picks.length ? await eachDevice((d) => runAutoExecutor(d, { picks }), { width: 6, devices: activeDevices, budgetMs: 150_000 }) : { devices: 0 };
    return { found: opened.length, picks: picks.length, ...r };
  },
  /** Rebuilds strategies from history and finished trades. */
  improve: async () => {
    const tips = await judgeTips().catch((err) => (console.warn("[improve] tips:", err.message), null));
    return { strategies: await learn(), tips };
  },
};

/** Longer than the 300s function limit, so a crashed run frees itself. */
const LEASE_MS = 330_000;

/** Both of these can build strategy versions, so they must not overlap. */
const SHARED_LEASE = { autoexec: "strategies", improve: "strategies" };

/** Run a job unless another instance is already running it. */
export async function runJob(name) {
  // improve runs four times a day; waiting out a scan beats losing six hours.
  const tries = name === "improve" ? 12 : 1;
  for (let i = 0; i < tries; i++) {
    if (i) await new Promise((r) => setTimeout(r, 5000));
    const r = await runOnceLeased(name);
    if (r) return r;
  }
  return { skipped: "already running" };
}

export async function runOnceLeased(name, work = JOBS[name]) {
  const now = Date.now();
  const key = `lease:${SHARED_LEASE[name] ?? name}`;
  await insertNew("app_state", [{ key, value: { until: 0 }, updated_at: new Date(0).toISOString() }], ["key"]);
  const held = await loadState(key);
  if (held?.until > now) return null;
  // Conditional on the stamp we just read, so only one contender succeeds.
  const mine = { until: now + LEASE_MS, holder: Math.random().toString(36).slice(2) };
  const [won] = await updateWhere("app_state", { key, "value->>until": String(held?.until ?? 0) }, { value: mine, updated_at: new Date(now).toISOString() });
  if (!won) return null;
  try {
    return await work();
  } finally {
    await saveState(key, { until: 0 }).catch(() => {});
  }
}
