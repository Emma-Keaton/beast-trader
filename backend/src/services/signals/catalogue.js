/**
 * Known public sources and how their past calls really did.
 *
 * `catalogue.json` holds the results the app ships with. The weekly training
 * measures every source again, together with the public channels users added
 * themselves, and its results replace these.
 */
import { readFileSync } from "node:fs";
import { hourly, monthOf, monthsBetween, pooled } from "../../ml/data/archive.js";
import { barsAfter } from "../../ml/data/onchain.js";
import { editSettings, findRows, getSettings, insertNew } from "../../store.js";
import { brain } from "../brain.js";
import { channelHistory } from "./history.js";
import { HOLD_HOURS, NEEDS, callsIn, follow, judgeSource } from "./verify.js";

const SHIPPED = JSON.parse(readFileSync(new URL("./catalogue.json", import.meta.url), "utf8"));
const YEAR = 365 * 86_400_000;
/** Raise this when tips are read differently, so old posts are read again. */
const READER = 2;
/** How many contract addresses one run looks up. The free price service allows about ten a minute. */
const MAX_LOOKUPS = 60;

export const catalogue = async () => (await brain()).sources ?? SHIPPED;
const same = (a, type, ref) => a.type === type && a.ref === ref;
/** With `enough`: a few lucky calls are not a record, and their average must not be shown as one. */
const withEnough = (s) => ({ ...s, enough: (s.calls ?? 0) >= NEEDS.calls });
export const pastOf = (list, type, ref) => { const s = list.find((x) => same(x, type, ref)); return s ? withEnough(s) : null; };

/** Passed first, then tips with enough calls to mean something, then those with too few. */
const rank = (s) => (s.verdict === "good" ? 0 : (s.calls ?? 0) < NEEDS.calls ? 3 : 1);
/** What a user may be shown: the known sources, plus any that proved good. Never who follows what. */
export const suggestions = (list) => list.filter((s) => s.known || s.verdict === "good").sort((a, b) => rank(a) - rank(b) || (b.average ?? -1) - (a.average ?? -1))
  .map(withEnough);

/**
 * Give a new user the sources that passed, once. Whatever they remove stays
 * removed, and a source that passes later is offered, not added.
 */
export async function seedSources(deviceId) {
  if ((await getSettings(deviceId))?.sources_seeded) return;
  const good = (await catalogue()).filter((s) => s.verdict === "good");
  if (!good.length) return; // nothing has earned it yet
  const already = (await findRows("signal_sources", { device_id: deviceId })).length > 0;
  await editSettings(deviceId, (s) => (s?.sources_seeded ? null : { ...s, sources_seeded: true }));
  if (already) return; // they chose their own
  await insertNew("signal_sources", good.slice(0, 5).map((s) => ({
    device_id: deviceId, source_type: s.type, source_ref: s.ref, source_name: s.name, is_active: true, settled_signals: 0, winning_signals: 0, total_pnl_pct: 0,
  })), ["device_id", "source_type", "source_ref"]);
}

/**
 * Measure every source again. `kept` is what the last run returned, so only
 * new posts are fetched.
 * @returns `{ sources, kept, cases }`
 */
export async function measureSources({ kept = null, now = Date.now(), historyOf = channelHistory, barsOf = hourly, coinBarsOf = barsAfter, log = () => {} } = {}) {
  const from = now - YEAR;
  const followed = await findRows("signal_sources", { source_type: "channel" }, { limit: 1000 });
  const names = new Map(SHIPPED.map((s) => [s.ref, { name: s.name, known: true }]));
  for (const s of followed) if (/^[a-z]\w{3,31}$/.test(s.source_ref) && !names.has(s.source_ref)) names.set(s.source_ref, { name: `@${s.source_ref}`, known: false });

  const old = kept?.reader === READER ? kept.channels : {};
  const channels = {};
  await pooled([...names.keys()], 6, async (ref) => {
    const before = old[ref] ?? { until: new Date(from).toISOString(), calls: [] };
    try {
      const posts = (await historyOf(ref, { since: before.until, maxPages: 300 })).filter((p) => p.at > before.until);
      const calls = (await callsIn(posts)).map((c) => ({ at: c.at, symbol: c.symbol, side: c.side, structured: { side: c.side, entry: c.structured.entry, stop_loss: c.structured.stop_loss, take_profits: c.structured.take_profits, address: c.structured.address } }));
      channels[ref] = { until: posts.at(-1)?.at ?? before.until, calls: [...before.calls, ...calls].filter((c) => c.at >= from) };
    } catch (err) {
      log(`${ref}: ${err.message}`);
      if (old[ref]) channels[ref] = old[ref];
    }
  });

  log(`${Object.keys(channels).length} channels read, ${Object.values(channels).reduce((n, c) => n + c.calls.length, 0)} calls`);

  const bars = {};
  const months = monthsBetween(monthOf(from), monthOf(now));
  const symbols = [...new Set(Object.values(channels).flatMap((c) => c.calls.filter((x) => !x.structured.address).map((x) => x.symbol)))];
  await pooled(symbols, 24, async (s) => (bars[s] = await barsOf(s, months).catch(() => [])));
  log(`hourly prices of ${symbols.length} coins`);

  // A contract address is one exact coin. Its ticker may belong to another one, so it is priced
  // by address. The answer is kept, because free history reaches back only six months.
  const byAddress = Object.values(channels).flatMap((c) => c.calls).filter((c) => c.structured.address && c.ret === undefined && c.at < now - (HOLD_HOURS + 2) * 3_600_000);
  for (const c of byAddress.slice(0, MAX_LOOKUPS)) {
    try {
      c.ret = follow(c, await coinBarsOf(c.structured.address, c.at, HOLD_HOURS));
    } catch (err) {
      log(`contract prices stopped early: ${err.message}`);
      break;
    }
  }
  if (byAddress.length) log(`${byAddress.filter((c) => typeof c.ret === "number").length} of ${byAddress.length} new contract calls priced`);
  const outcome = (c) => (c.structured.address ? (c.ret ?? null) : follow(c, bars[c.symbol]));
  const sources = Object.entries(channels).map(([ref, { calls }]) => {
    const results = calls.map((c) => ({ at: c.at, ret: outcome(c) })).filter((r) => r.ret !== null);
    return { type: "channel", ref, ...names.get(ref), ...judgeSource(results, { from, to: now }), found: calls.length, checked_at: new Date(now).toISOString() };
  });
  return {
    sources,
    kept: { reader: READER, channels },
    // The same calls, ready to teach the referee. It has no past prices for coins named by address.
    cases: Object.values(channels).flatMap((c) => c.calls).filter((c) => !c.structured.address).map((c) => ({
      t: c.at, symbol: c.symbol, chain: "cex", side: c.side, kind: "tip", entry: c.structured.entry[0] ?? null, stop: c.structured.stop_loss, target: c.structured.take_profits[0] ?? null, ret: follow(c, bars[c.symbol]),
    })).filter((c) => c.ret !== null),
  };
}
