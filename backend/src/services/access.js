/** Who the admin is, who is blocked, and the record of what the admin did. */
import { config } from "../config.js";
import { TtlCache } from "../core/cache.js";
import { insertRow, loadState, saveState } from "../store.js";

/** Only a verified Telegram sign-in can be the admin, never an id somebody typed. */
export const isAdmin = (deviceId) => /^tg:\d+$/.test(deviceId ?? "") && config.telegram.adminIds.includes(deviceId.slice(3));

const KEY = "blocked_users";
const cache = new TtlCache({ max: 1, staleMs: 10 * 60_000, name: "blocked" });

/** `{ [deviceId]: when }`. Another server notices a change within 15 seconds. */
export const blockedUsers = () => cache.fetch(KEY, async () => (await loadState(KEY)) ?? {}, 15_000);
export const isBlocked = async (deviceId) => Object.hasOwn(await blockedUsers(), deviceId);

export async function setBlocked(deviceId, on) {
  const now = { ...((await loadState(KEY)) ?? {}) };
  if (on) now[deviceId] = new Date().toISOString();
  else delete now[deviceId];
  await saveState(KEY, now);
  cache.clear();
}

/** People the admin lets use real money while it is being tried out. Everyone else has practice money. */
const TESTERS = "testers";
export const MAX_TESTERS = 20;
const invited = new TtlCache({ max: 1, staleMs: 10 * 60_000, name: "testers" });
export const testers = () => invited.fetch(TESTERS, async () => (await loadState(TESTERS)) ?? {}, 15_000);
export const isTester = async (deviceId) => isAdmin(deviceId) || Object.hasOwn(await testers(), deviceId);

/** @returns why it could not be done, or null */
export async function setTester(deviceId, on) {
  const now = { ...((await loadState(TESTERS)) ?? {}) };
  if (on && !Object.hasOwn(now, deviceId) && Object.keys(now).length >= MAX_TESTERS) return `All ${MAX_TESTERS} places are taken. Remove somebody first.`;
  if (on) now[deviceId] ??= new Date().toISOString();
  else delete now[deviceId];
  await saveState(TESTERS, now);
  invited.clear();
  return null;
}

export const BLOCKED = "This account has been blocked.";

export async function refuseBlocked(req, res, next) {
  try {
    return (await isBlocked(req.deviceId)) ? res.status(403).json({ error: BLOCKED }) : next();
  } catch (err) {
    return next(err);
  }
}

/** Every admin action is kept, whether it came from the app or the bot. */
export const record = (admin, action, target = null, detail = null) => insertRow("admin_log", { admin, action, target, detail });
