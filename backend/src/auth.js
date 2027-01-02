import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { config } from "./config.js";

/**
 * People sign in by opening the app from the Telegram bot: Telegram signs
 * `initData`, and the identity (`deviceId`) becomes `tg:<user id>`.
 *
 * On a developer's computer a random device id works too, so the app can be
 * run without a bot. The live server refuses those, old sessions included.
 *
 * Telegram ids are public and guessable, so a `tg:` identity is only ever issued
 * after the signature verifies. Accepting one from a header would let anyone
 * trade as anyone.
 */

const DEVICE_ID = /^[A-Za-z0-9_-]{16,64}$/;
const INIT_DATA_MAX_AGE_S = 24 * 3600;

export const TELEGRAM_ONLY = "Open Beast Trader from its Telegram bot to sign in.";

export const telegramIdentity = (userId) => `tg:${userId}`;

/** A device id we are willing to issue a development session for. */
export function isDeviceId(id) {
  return typeof id === "string" && DEVICE_ID.test(id) && !/^\d+$/.test(id);
}

export function issueToken(deviceId) {
  return jwt.sign({ sub: deviceId, typ: "device-session" }, config.jwtSecret, {
    expiresIn: `${config.jwtTtlDays}d`,
  });
}

export function verifyToken(token) {
  return jwt.verify(token, config.jwtSecret, { algorithms: ["HS256"] });
}

/** Constant-time comparison that tolerates different lengths. */
export function safeEqual(a, b) {
  const h = (x) => crypto.createHash("sha256").update(String(x ?? "")).digest();
  return crypto.timingSafeEqual(h(a), h(b));
}

/**
 * Verify Telegram Mini App `initData`.
 * https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 *
 * @returns the Telegram user, or null when the data is forged, stale or malformed
 */
export function verifyInitData(initData, { botToken = config.telegram.botToken, now = Date.now() } = {}) {
  if (!botToken || typeof initData !== "string" || initData.length > 8192) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) return null;
  params.delete("hash");
  const check = [...params].map(([k, v]) => `${k}=${v}`).sort().join("\n");
  const secret = crypto.createHmac("sha256", "WebAppData").update(botToken).digest();
  const expected = crypto.createHmac("sha256", secret).update(check).digest("hex");
  if (!safeEqual(expected, hash)) return null;
  const age = now / 1000 - Number(params.get("auth_date"));
  if (!Number.isFinite(age) || age > INIT_DATA_MAX_AGE_S || age < -300) return null;
  try {
    const user = JSON.parse(params.get("user") ?? "null");
    return user?.id ? user : null;
  } catch {
    return null;
  }
}

export function requireDevice(req, res, next) {
  const auth = req.header("Authorization");
  if (auth?.startsWith("Bearer ")) {
    try {
      const session = verifyToken(auth.slice(7));
      // Other passes are signed with the same secret, and must not open an account.
      if (session.typ !== "device-session" || !session.sub) throw new Error("not a session");
      req.deviceId = session.sub;
      req.signedInAt = session.iat;
    } catch {
      return res.status(401).json({ error: "invalid token" });
    }
    if (config.production && !String(req.deviceId).startsWith("tg:")) return res.status(401).json({ error: TELEGRAM_ONLY });
    return next();
  }
  // The bare header is a local-development convenience only.
  const deviceId = req.header("X-Device-ID");
  if (!config.production && isDeviceId(deviceId)) {
    req.deviceId = deviceId;
    return next();
  }
  return res.status(401).json({ error: "a session is required" });
}
