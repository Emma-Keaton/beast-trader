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
