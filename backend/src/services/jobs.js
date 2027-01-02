/** Scheduled work, callable from a timer (long-running host) or a request (Vercel). */
import { activeDevices, devicesWithWatchlist, everyRow, loadState, saveState, insertNew, updateWhere } from "../store.js";
import { config } from "../config.js";
import { esc, sendMessage } from "../core/telegramApi.js";
import { blockedUsers } from "./access.js";
import { runOnce } from "./poller.js";
import { copyArbitrage, runAutoExecutor } from "./autoexec.js";
import { runArbitrage } from "./arbitrage.js";
import { collectFlow } from "./marketflow.js";
import { collectNewCoins } from "./newcoins.js";
import { updateHomes } from "./homechain.js";
import { listedCoins } from "./bars.js";
import { pollSources } from "./signals/sources.js";
import { notifyMovements, notifySignal, sendDailySummaries, setupBot } from "./telegram.js";
import { syncSafety } from "./safety.js";
import { warmExchange } from "./exchange.js";
import { loadBoard, saveBoard } from "../ml/scoreboard.js";
import { liveArbitrageEnabled, liveTradingEnabled } from "./executor.js";
import { evenOut, tradeGaps } from "./livearb.js";
import { tellWaiting } from "./arbstart.js";
import { careForAll } from "./walletcare.js";
import { managePositions } from "./onchain/trade.js";
import { manageExchangePositions } from "./exchangePositions.js";
import { closePractice } from "./practice.js";
import { freshPicks, learn, scan, settle } from "./lab.js";
import { collectIdeas } from "./aimodel/index.js";
import { judgeTips } from "./signals/hindsight.js";

/** Work through devices a few at a time, stopping before the host's time limit. */
async function eachDevice(fn, { budgetMs = 240_000, width = 4, devices = devicesWithWatchlist } = {}) {
  const blocked = await blockedUsers();
  // In a new order each time, so when time runs out it is not always the same people who wait.
  const queue = (await devices()).filter((d) => !blocked[d]).map((d) => [Math.random(), d]).sort((a, b) => a[0] - b[0]).map(([, d]) => d);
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
    return r;
  },
  signals: async () => {
    if (liveTradingEnabled()) await warmExchange().catch((err) => console.warn("[jobs] exchange warm-up failed:", err.message));
    return pollSources({ onResult: notifySignal });
  },
  flow: () => flow(["cex", "okx", "coinbase", "gate", "futures", "ethereum", "solana"]),
  dex: async () => {
    const [moves, fresh, homes] = await Promise.all([
      flow(["dex", "movers"]),
      collectNewCoins().catch((err) => (console.warn("[new] failed:", err.message), { error: err.message })),
      listedCoins().catch(() => ({})).then((prices) => updateHomes({ prices })).catch((err) => (console.warn("[homes] failed:", err.message), { error: err.message })),
    ]);
    return { ...moves, new_coins: fresh, home_chains: homes };
  },
  daily: sendDailySummaries,
  /** Sells at the stop, target or time limit: practice, on-chain and exchange. */
  positions: async () => {
    // First, or a result booked below would be counted on top of old numbers.
    await syncSafety();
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
  /** Looks for arbitrage on every exchange, and copies what it finds at once. */
  arbitrage: async () => {
    await syncSafety();
    const { opened, ended, view, problems } = await runArbitrage();
    const each = (fn) => eachDevice(fn, { width: 6, devices: activeDevices, budgetMs: 40_000 });
    // Real orders race the market, so they don't wait for the practice copies.
    let real = 0;
    const [copies] = opened.length
      ? await Promise.all([each((d) => copyArbitrage(d, opened)), liveArbitrageEnabled() ? each(async (d) => { real += await tradeGaps(d, opened); }) : null])
      : [{ devices: 0 }];
    // Afterwards, so a coin is never moved away from under a gap that was just found.
    if (liveArbitrageEnabled()) await each((d) => evenOut(d));
    return { real, opened: opened.length, ended, coins: view.gaps.coins, exchanges: view.gaps.exchanges, problems, ...copies };
  },
  /** Looks after everyone's Beast wallet: arrivals, network fees, USDT and reminders. */
  wallets: async () => {
    const r = await careForAll({ each: (fn, people) => eachDevice(fn, { width: 4, devices: async () => people }), tellAdmins: alertAdmins });
    return { ...r, told: await tellWaiting(await everyRow("device_settings", {}, { order: "device_id.asc" })) };
  },
  /** Looks after the AI models people connected, and asks each for new rules once a week. */
  ideas: () => collectIdeas(),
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

/** How often each job is expected, in minutes. The timetable itself is supabase/cron.sql. */
const EVERY_MIN = { signals: 1, flow: 1, positions: 1, arbitrage: 2, wallets: 2, poll: 2, dex: 10, autoexec: 10, improve: 360, daily: 1440, ideas: 1440 };
const FAILS_BEFORE_ALERT = 3;

const pausedJobs = async () => (await loadState("jobs_paused")) ?? [];
export async function pauseJob(name, on) {
  const rest = (await pausedJobs()).filter((n) => n !== name);
  await saveState("jobs_paused", on ? [...rest, name] : rest);
}

/** Tell the admin once when a job keeps failing, and once when it works again. */
export async function alertAdmins(text) {
  await Promise.allSettled(config.telegram.adminIds.map((id) => sendMessage(id, text)));
}

/** Keep how the last run went. A problem here must never fail the job itself. */
async function noteRun(name, started, result, error) {
  try {
    const before = (await loadState(`job:${name}`)) ?? {};
    const fails = error ? (before.fails ?? 0) + 1 : 0;
    const now = Date.now();
    await saveState(`job:${name}`, { at: new Date(now).toISOString(), ms: now - started, ok: !error, error, fails, result, ok_at: error ? (before.ok_at ?? null) : new Date(now).toISOString() });
    if (fails === FAILS_BEFORE_ALERT) await alertAdmins(`⚠️ <b>The ${esc(name)} job has failed ${fails} times in a row</b>\n${esc(error)}`);
    if (!error && before.fails >= FAILS_BEFORE_ALERT) await alertAdmins(`✅ The ${esc(name)} job works again.`);
  } catch (err) {
    console.warn(`[jobs] ${name}: could not keep the result:`, err.message);
  }
}

/** Some jobs do several things and report the part that failed instead of stopping. */
const failedPart = (r) => Object.entries(r ?? {}).filter(([, v]) => v?.error === true).map(([k]) => `${k} failed`).join(", ") || null;

export async function jobReport(now = Date.now()) {
  const [rows, paused] = await Promise.all([Promise.all(Object.keys(EVERY_MIN).map((n) => loadState(`job:${n}`))), pausedJobs()]);
  return Object.entries(EVERY_MIN).map(([name, every], i) => ({
    name, every_min: every, paused: paused.includes(name), ...(rows[i] ?? { at: null }),
    // Three turns missed means the timetable has stopped, which no job can report about itself.
    late: !paused.includes(name) && Boolean(rows[i]) && now - Date.parse(rows[i].at) > (3 * every + 5) * 60_000,
  }));
}

/** Run a job unless it is paused or another instance is already running it. */
export async function runJob(name, { byHand = false } = {}) {
  if (!byHand && (await pausedJobs()).includes(name)) return { skipped: "paused by the admin" };
  const started = Date.now();
  try {
    const r = await runInTurn(name);
    if (r && !r.skipped) await noteRun(name, started, r, failedPart(r));
    return r;
  } catch (err) {
    await noteRun(name, started, null, String(err?.message ?? err).slice(0, 300));
    throw err;
  }
}

async function runInTurn(name) {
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
