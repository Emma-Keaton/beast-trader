/** Long-running server: local development, Render, or any VM. Vercel uses `api/index.js`. */
import { config, productionProblems } from "./config.js";
import { createApp } from "./app.js";
import { startPoller } from "./services/poller.js";
import { syncSafety } from "./services/safety.js";
import { warmRegistry } from "./ml/strategies.js";
import { startIntradayCollector } from "./ml/intraday.js";

for (const p of productionProblems()) console.error(`[config] ${p}`);

// Warm shared state without blocking startup: a failure falls back to the rules tier.
warmRegistry()
  .then((m) => console.log(`[registry] champion=${m.champion ? "loaded" : "none"} challengers=${m.challengers.length}`))
  .catch((err) => console.warn("[registry] warm failed:", err.message));
await syncSafety();

startPoller();

// Off by default so a local run does not spend the rate limit unasked.
if (process.env.COLLECT_INTRADAY === "true") {
  const interval = process.env.COLLECT_INTERVAL || "15m";
  startIntradayCollector({ interval, bars: Number(process.env.COLLECT_BARS || 2000) });
  console.log(`[collect] intraday ${interval} collector started`);
}

createApp().listen(config.port, () => {
  console.log(`[beast-trader] backend :${config.port} | mode=${config.tradingMode} | poll=${config.pollIntervalMs}ms`);
});
