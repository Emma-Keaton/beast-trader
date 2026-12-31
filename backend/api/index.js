/**
 * Vercel entrypoint. Every path is rewritten here by vercel.json.
 *
 * No timers: a serverless process is frozen between requests. Scheduled work
 * arrives as requests to /api/cron/* from Supabase pg_cron (supabase/cron.sql).
 */

/** Loaded inside a try, so a failed start can say what is wrong instead of only "crashed". */
async function start() {
  const { productionProblems } = await import("../src/config.js");
  const problems = productionProblems();
  for (const p of problems) console.error(`[config] ${p}`);
  // Loaded even with settings missing, so that every problem shows on the first try.
  const [{ createApp }, { warmRegistry }] = await Promise.all([import("../src/app.js"), import("../src/ml/strategies.js")]);
  if (problems.length) return { problems };
  await warmRegistry().catch((err) => console.warn("[registry] warm failed:", err.message));
  return { app: createApp() };
}

/** Which file failed and how. Never a message, which could repeat a setting's value. */
function place(err) {
  const file = /(?:src|api|node_modules)[\\/][^\s:)'"]+(?::\d+)?/;
  const missing = /MODULE_NOT_FOUND/.test(err?.code) ? (/package '([^']+)'/.exec(err.message)?.[1] ?? file.exec(err.message)?.[0]) : null;
  return { type: err?.code ?? err?.name ?? "Error", at: missing ?? file.exec(err?.stack?.split("\n").slice(1).join("\n") ?? "")?.[0] ?? null };
}

const ready = start().catch((err) => {
  console.error("[start]", err);
  return { failed: place(err) };
});

export default async function handler(req, res) {
  const { app, problems, failed } = await ready;
  if (app) return app(req, res);
  // Refuse rather than run with throwaway keys or a disk that forgets. The
  // details are in the logs, not the response.
  res.statusCode = 503;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(failed ? { error: "The server could not start.", ...failed } : { error: "The server is not configured yet.", missing: problems.length }));
}
