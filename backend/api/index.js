/**
 * Vercel entrypoint. Every path is rewritten here by vercel.json.
 *
 * No timers: a serverless process is frozen between requests. Scheduled work
 * arrives as requests to /api/cron/* from Supabase pg_cron (supabase/cron.sql).
 */
import { productionProblems } from "../src/config.js";
import { createApp } from "../src/app.js";
import { warmRegistry } from "../src/ml/strategies.js";

const problems = productionProblems();
for (const p of problems) console.error(`[config] ${p}`);

const app = createApp();
const warm = warmRegistry().catch((err) => console.warn("[registry] warm failed:", err.message));

export default async function handler(req, res) {
  if (problems.length) {
    // Refuse rather than run with throwaway keys or a disk that forgets. The
    // details are in the logs, not the response.
    res.statusCode = 503;
    res.setHeader("content-type", "application/json");
    return res.end(JSON.stringify({ error: "The server is not configured yet.", missing: problems.length }));
  }
  await warm;
  return app(req, res);
}
