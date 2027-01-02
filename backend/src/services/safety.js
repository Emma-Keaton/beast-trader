/**
 * Safety state shared by every instance.
 *
 * The breakers in `ml/circuit.js` live in process memory. On serverless that
 * makes a halt disappear with the instance that raised it, so the state is
 * mirrored to `app_state` and re-read before any order.
 *
 * The manual kill switch has its own row: an instance saving routine breaker
 * counters must never be able to overwrite a human's decision to stop.
 */
import { usingSupabase } from "../config.js";
import { getBreaker } from "../ml/circuit.js";
import { AUTO_CHAINS, chainBreaker } from "../ml/chains.js";
import { loadState, saveState } from "../store.js";
import { syncSwitches } from "./switches.js";

const FIELDS = ["state", "reason", "equity", "peak", "consecutiveLosses", "lastPriceAt", "trippedAt", "history", "seen"];
const pick = (b) => Object.fromEntries(FIELDS.map((f) => [f, b[f]]));

const all = () => [["global", getBreaker()], ...AUTO_CHAINS.map((c) => [c, chainBreaker(c)])];

/**
 * `halted` stops new trades. `exitsHalted` also stops selling what is held: a
 * pause must not switch off everybody's stop losses unless that was asked for.
 *
 * @returns `{ ok, halted, exitsHalted, reason, by, at }`. `ok: false` means the state could not be
 *   read, which callers placing real orders must treat as halted.
 */
export async function syncSafety() {
  try {
    const [kill, saved] = await Promise.all([
      loadState("kill_switch"),
      usingSupabase ? loadState("breakers") : null,
      syncSwitches(),
    ]);
    for (const [key, b] of saved ? all() : []) if (saved[key]) Object.assign(b, saved[key]);
    return { ok: true, halted: Boolean(kill?.halted), exitsHalted: Boolean(kill?.halted && kill.exits), reason: kill?.reason ?? "", by: kill?.by ?? null, at: kill?.at ?? null };
  } catch (err) {
    return { ok: false, halted: true, exitsHalted: true, reason: `safety state unavailable: ${err.message}` };
  }
}

/**
 * Save the stops. A stop another instance raised meanwhile is kept, because
 * saving older numbers over it would quietly switch trading back on.
 */
export async function persistBreakers({ cleared = false } = {}) {
  if (!usingSupabase) return;
  const saved = cleared ? null : await loadState("breakers");
  for (const [key, b] of all()) if (saved?.[key]?.state === "open" && b.canTrade()) Object.assign(b, saved[key]);
  await saveState("breakers", Object.fromEntries(all().map(([k, b]) => [k, pick(b)])));
}

/** @param exits also stop selling what is held, at stops and targets too */
export async function setKillSwitch(halted, by, reason = "", { exits = false } = {}) {
  const value = { halted: Boolean(halted), exits: Boolean(halted && exits), by, reason: reason || (halted ? "halted by an admin" : ""), at: new Date().toISOString() };
  await saveState("kill_switch", value);
  if (!halted) await clearStops();
  return value;
}

/** Every automatic stop and what set it off. */
export const stops = () => all().map(([id, b]) => ({ id, state: b.state, reason: b.reason, losses: b.consecutiveLosses, at: b.trippedAt }));

/** Let trading continue after an automatic stop: on one chain, or everywhere. */
export async function clearStops(id = null) {
  await syncSafety();
  const hit = all().filter(([key]) => !id || key === id);
  for (const [, b] of hit) b.resume();
  await persistBreakers({ cleared: true });
  return hit.length > 0;
}
