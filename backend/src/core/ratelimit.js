/**
 * Fixed-window limiter, held in process memory.
 *
 * On serverless each instance counts separately, so this blunts accidental loops
 * and casual abuse rather than a distributed attack; use the host's firewall for that.
 */
export function rateLimit({ windowMs = 60_000, max = 120, key = (req) => req.ip } = {}) {
  const hits = new Map();
  return (req, res, next) => {
    const now = Date.now();
    const k = String(key(req));
    let e = hits.get(k);
    if (!e || now >= e.reset) {
      if (hits.size > 10_000) hits.clear();
      e = { n: 0, reset: now + windowMs };
      hits.set(k, e);
    }
    if (++e.n > max) {
      res.set("Retry-After", String(Math.ceil((e.reset - now) / 1000)));
      return res.status(429).json({ error: "Too many requests. Please slow down." });
    }
    next();
  };
}
