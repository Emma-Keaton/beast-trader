/** What someone still has to do before arbitrage with real money can start, and how it is going once it did. */
import { findRows, getSettings } from "../store.js";
import { isTester } from "./access.js";
import { ARB_EXCHANGES, venueName } from "./arbitrage.js";
import { capabilities } from "./capabilities.js";
import { liveArbitrageEnabled } from "./executor.js";
import { funds } from "./funds.js";
import { standings } from "./lab.js";

/** What each of the two exchanges needs in USDT, for the smallest amount a person can start with. */
export const ENOUGH_USD = 25;
const MONTH = 30 * 86_400_000;

/** Coins whose gaps came up most, with the exchange that paid more. That is where the coin has to be. */
export function usualGaps(trades, mine = ARB_EXCHANGES) {
  const seen = new Map();
  for (const t of trades) {
    const r = t.evidence?.route;
    if (!r || !mine.includes(r.buy) || !mine.includes(r.sell)) continue;
    const key = `${t.symbol}:${r.sell}`;
    const g = seen.get(key) ?? { symbol: t.symbol, sell: r.sell, sell_name: venueName(r.sell), buy_names: new Set(), times: 0 };
    g.times++;
    g.buy_names.add(venueName(r.buy));
    seen.set(key, g);
  }
  return [...seen.values()].sort((a, b) => b.times - a.times).slice(0, 5).map((g) => ({ ...g, buy_names: [...g.buy_names] }));
}

export async function arbitrageSetup(deviceId, { fundsOf = funds } = {}) {
  const settings = (await getSettings(deviceId)) ?? {};
  const [money, trades, board] = await Promise.all([
    fundsOf(deviceId, settings),
    findRows("lab_trades", { strategy: "arb_gap" }, { limit: 1000, since: ["opened_at", new Date(Date.now() - MONTH).toISOString()], order: "opened_at.desc" }),
    standings(),
  ]);
  const exchanges = ARB_EXCHANGES.map((id) => {
    const s = money.sources.find((x) => x.id === id);
    return {
      id, label: venueName(id), connected: Boolean(s), ok: s?.ok ?? null, usdt: s?.ok ? s.free_usd : null,
      coins: (s?.assets ?? []).filter((a) => !["USD", "USDT", "USDC"].includes(a.symbol) && a.value_usd >= ENOUGH_USD).map(({ symbol, value_usd }) => ({ symbol, value_usd })),
    };
  });
  const ready = exchanges.filter((e) => e.ok);
  const connected = exchanges.filter((e) => e.connected).map((e) => e.id);
  const { symbol, home, away, total_usd, paid_usd, started_at } = settings.arb ?? {};
  const caps = capabilities(settings);
  const live = settings.trading_mode === "live";
  const steps = {
    exchanges: ready.length >= 2,
    // Beast buys the coin itself, so dollars on both sides are all it needs.
    dollars: Boolean(settings.arb) || ready.filter((e) => e.usdt >= ENOUGH_USD).length >= 2,
    automatic: live && caps.isAutonomous,
    proven: board.find((s) => s.id === "arb_gap")?.level === "proven",
  };
  return {
    open: liveArbitrageEnabled(),
    on: settings.real_arbitrage === true,
    stopped: settings.real_arbitrage_stopped ?? null,
    live,
    invited: await isTester(deviceId),
    /** Tapped Start before it was ready, and is told when it is. */
    waiting: settings.arb_waiting ?? null,
    started: settings.arb ? { symbol, home: venueName(home), away: venueName(away), total_usd, paid_usd, started_at } : null,
    enough_usd: ENOUGH_USD,
    exchanges,
    steps,
    ready: Object.values(steps).every(Boolean),
    usual: usualGaps(trades, connected.length >= 2 ? connected : ARB_EXCHANGES),
    days: 30,
  };
}
