/** What the admin area shows. Read only, and never any key or wallet detail. */
import { config, productionProblems } from "../config.js";
import { clientHealth } from "../core/http.js";
import { everyRow, findRows, verifySupabase } from "../store.js";
import { MAX_TESTERS, blockedUsers, isAdmin, testers } from "./access.js";
import { capabilities } from "./capabilities.js";
import { switchState } from "./switches.js";
import { jobReport } from "./jobs.js";
import { standings, strategiesOffForAll } from "./lab.js";
import { sourceHealth } from "./marketflow.js";
import { stops, syncSafety } from "./safety.js";
import { walletConnected, walletEnabled } from "./onchain/wallet.js";

const DAY = 86_400_000;
const OPEN = ["filled_paper", "filled_live", "submitting", "submitted_live", "closing"];
const openTrades = async () => (await Promise.all(OPEN.map((status) => everyRow("orders", { status })))).flat();
const total = (rows, field) => Number(rows.reduce((t, o) => t + (Number(o[field]) || 0), 0).toFixed(2));
const allUsers = () => everyRow("device_settings", {}, { order: "device_id.asc" });

export async function overview(now = Date.now()) {
  const safety = await syncSafety();
  const since = { since: ["settled_at", new Date(now - DAY).toISOString()] };
  const [database, rows, blocked, open, done, jobs, strategies, off, feeds] = await Promise.all([
    verifySupabase(), allUsers(), blockedUsers(), openTrades(), everyRow("orders", { status: "settled" }, since), jobReport(now), standings(), strategiesOffForAll(), sourceHealth(now).catch(() => []),
  ]);
  const of = (list, mode) => list.filter((o) => (o.mode === "live") === (mode === "live"));
  const part = (mode) => ({ open: of(open, mode).length, open_usd: total(of(open, mode), "notional_usd"), finished_24h: of(done, mode).length, result_24h: total(of(done, mode), "pnl_usd") });
  return {
    problems: productionProblems(),
    database: { connected: database.connected, detail: database.detail },
    network: config.network,
    real_money: switchState(),
    wallets_enabled: walletEnabled(),
    safety: { ...safety, stops: stops() },
    users: { total: rows.length, new_24h: rows.filter((r) => now - Date.parse(r.created_at) < DAY).length, live: rows.filter((r) => r.settings?.trading_mode === "live").length, blocked: Object.keys(blocked).length, testers: Object.keys(await testers()).length, max_testers: MAX_TESTERS },
    paper: part("paper"),
    live: part("live"),
    jobs,
    strategies: strategies.map(({ id, name, level, open: held }) => ({ id, name, level, open: held, on: !off.includes(id) })),
    sources: [...feeds.map((f) => ({ name: f.name, ok: f.ok, waiting: !f.last })), ...clientHealth().map((h) => ({ name: h.host, ok: h.state === "closed" }))],
  };
}

export async function users() {
  const [rows, blocked, open, invited] = await Promise.all([allUsers(), blockedUsers(), openTrades(), testers()]);
  const held = Map.groupBy(open, (o) => o.device_id);
  return rows
    .map(({ device_id: id, settings, created_at }) => {
      const caps = capabilities(settings ?? {});
      const mine = held.get(id) ?? [];
      return {
        id, joined: created_at, mode: caps.trading_mode, authority: caps.trade_authority, autopilot: settings?.autopilot !== false, blocked: blocked[id] ?? null, tester: isAdmin(id) || Object.hasOwn(invited, id), admin: isAdmin(id),
        exchanges: Object.keys(settings?.exchanges ?? {}), wallet: walletConnected(settings), open_paper: mine.filter((o) => o.mode !== "live").length, open_live: mine.filter((o) => o.mode === "live").length,
      };
    })
    .sort((a, b) => String(b.joined).localeCompare(String(a.joined)));
}

export const trades = async (mode) =>
  (await findRows("orders", mode ? { mode } : {}, { limit: 100 })).map(({ features: _f, ...o }) => o);

/** What the AI did or refused, and why. */
export const decisions = async () =>
  (await findRows("research_logs", { "data_json->>kind": "auto_exec" }, { limit: 100 })).map((r) => ({
    id: r.id, at: r.created_at, user: r.device_id, symbol: r.token, action: r.data_json.action, reasons: r.data_json.reasons, mode: r.data_json.mode, usd: r.data_json.notional_usd,
  }));
