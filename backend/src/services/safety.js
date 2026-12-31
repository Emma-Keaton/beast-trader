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

const FIELDS = ["state", "reason", "equity", "peak", "consecutiveLosses", "lastPriceAt", "trippedAt", "history", "seen"];
const pick = (b) => Object.fromEntries(FIELDS.map((f) => [f, b[f]]));

const all = () => [["global", getBreaker()], ...AUTO_CHAINS.map((c) => [c, chainBreaker(c)])];

/**
 * @returns `{ ok, halted, reason }`. `ok: false` means the state could not be
 *   read, which callers placing real orders must treat as halted.
 */
export async function syncSafety() {
  try {
    const [kill, saved] = await Promise.all([
      loadState("kill_switch"),
      usingSupabase ? loadState("breakers") : null,
    ]);
    for (const [key, b] of saved ? all() : []) if (saved[key]) Object.assign(b, saved[key]);
    return { ok: true, halted: Boolean(kill?.halted), reason: kill?.reason ?? "" };
  } catch (err) {
    return { ok: false, halted: true, reason: `safety state unavailable: ${err.message}` };
  }
}

export async function persistBreakers() {
  if (!usingSupabase) return;
  await saveState("breakers", Object.fromEntries(all().map(([k, b]) => [k, pick(b)])));
}

export async function setKillSwitch(halted, by, reason = "") {
  const value = { halted: Boolean(halted), by, reason: reason || (halted ? "halted by an admin" : ""), at: new Date().toISOString() };
  await saveState("kill_switch", value);
  if (!halted) {
    await syncSafety();
    for (const [, b] of all()) b.resume();
    await persistBreakers();
  }
  return value;
}
