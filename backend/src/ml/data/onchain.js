/**
 * Turns stored pool readings into practice for the on-chain strategy: every
 * time a pool met its rules, what would have happened next?
 *
 * The readings give the moment of entry as it looked then. What followed comes
 * from GeckoTerminal's hourly prices, because a coin that falls out of the
 * trending lists is no longer read, and that is exactly when it loses money.
 *
 * One thing cannot be replayed: the token safety check. Running it today would
 * use knowledge nobody had at the time, so these results lean slightly worse
 * than real practice.
 */
import { STRATEGIES, levels } from "../lab/strategies.js";
import { costOf } from "../lab/record.js";
import { everyRow, findRows } from "../../store.js";
import { onchainInputs, onchainProblem, scoutProblem } from "../../services/lab.js";

const HOUR = 3_600_000;
const NETWORK = { ethereum: "eth", polygon: "polygon_pos", avalanche: "avax" };
const PARAMS = STRATEGIES.onchain.params;
export const HOLD_MS = PARAMS.maxBars * 4 * HOUR;

export const asPair = (r) => ({
  symbol: r.symbol, chain: r.chain, address: r.address, price_usd: Number(r.price_usd), liquidity_usd: Number(r.liquidity_usd), volume_h24: Number(r.volume_usd),
  change_1h: Number(r.price_change_1h), change_24h: Number(r.price_change_24h), buys_1h: r.buys_1h, sells_1h: r.sells_1h,
});

/** Readings that met the strategy's rules, oldest first, after `since`, and old enough to have an ending. */
export async function entries({ since = "1970-01-01T00:00:00Z", now = Date.now() } = {}) {
  const out = [];
  const until = new Date(now - HOLD_MS - 2 * HOUR).toISOString();
  for (let offset = 0; ; offset += 1000) {
    const page = await findRows("dex_snapshots", {}, {
      order: "ts.asc,id.asc", limit: 1000, offset,
      range: [["ts", "gte", since], ["ts", "lte", until], ["price_change_1h", "gte", 3], ["price_change_1h", "lte", 30], ["price_change_24h", "gte", 0], ["price_change_24h", "lte", 150]],
    });
    out.push(...page.filter((r) => r.ts > since && r.address && r.pair_address && r.buys_1h !== null && r.buys_1h !== undefined && Number(r.price_usd) > 0 && !onchainProblem(asPair(r))));
    if (page.length < 1000) return out;
  }
}

/** Buy at `price` at time `t`; `bars` are hourly `[seconds, o, h, l, c]`, oldest first. Null when they do not cover it. */
export function follow(price, t, bars, params = PARAMS) {
  const { stop, target } = levels("onchain", params, price);
  const hold = params.maxBars * 4 * HOUR;
  const mine = bars.filter((b) => b[0] * 1000 >= t && b[0] * 1000 < t + hold);
  if (!mine.length || mine[0][0] * 1000 - t > 6 * HOUR) return null;
  // The two sources must be talking about the same thing.
  if (Math.abs(Math.log(mine[0][1] / price)) > Math.log(2)) return null;
  for (const [s, o, h, l] of mine) {
    if (l <= stop) return { ret: Math.min(stop, o) / price - 1 - costOf("dex"), end: s * 1000 + HOUR };
    if (h >= target) return { ret: Math.max(target, o) / price - 1 - costOf("dex"), end: s * 1000 + HOUR };
  }
  return { ret: mine.at(-1)[4] / price - 1 - costOf("dex"), end: t + hold };
}

/* ── every reading, for the strategy that scores all coins ────────────────── */

const SCOUT = STRATEGIES.scout.params;
const SCOUT_MS = SCOUT.maxBars * 4 * HOUR;
/** Readings come every ten minutes. After this long without one, nobody was watching. */
const BLIND_MS = 2 * HOUR;
const COLUMNS = "symbol,chain,address,pair_address,ts,price_usd,liquidity_usd,volume_usd,price_change_1h,price_change_24h,buys_1h,sells_1h";

/**
 * What happened after one reading, told by the readings that followed.
 * Returns null when they stop too early to know.
 */
export function followReadings(price, t, later) {
  const { stop, target } = levels("scout", SCOUT, price);
  let last = { at: t, price };
  for (const r of later) {
    const at = Date.parse(r.ts);
    if (at <= t) continue;
    if (at - last.at > BLIND_MS) return null;
    if (at > t + SCOUT_MS) break;
    last = { at, price: Number(r.price_usd) };
    if (last.price <= stop || last.price >= target) return { ret: last.price / price - 1 - costOf("dex"), end: at };
  }
  return t + SCOUT_MS - last.at > BLIND_MS ? null : { ret: last.price / price - 1 - costOf("dex"), end: t + SCOUT_MS };
}

/**
 * Teaches from all market movements: each coin on each chain is followed from
 * one reading to its end, then from the next, whatever it did. A coin that fell
 * out of the lists is looked up at GeckoTerminal, because leaving those out
 * would hide the losses.
 */
export async function replayReadings(known, { btc = () => 0, moodAt = () => 0, barsOf = (r) => poolHours(r, Date.parse(r.ts) + SCOUT_MS + HOUR, SCOUT_MS / HOUR + 2), now = Date.now(), max = 150, gapMs = 6500 } = {}) {
  const ends = { ...known?.ends };
  const since = known?.upTo ?? "1970-01-01T00:00:00Z";
  const until = new Date(now - SCOUT_MS - 2 * HOUR).toISOString();
  const rows = await everyRow("dex_snapshots", {}, { order: "ts.asc,id.asc", range: [["ts", "gte", since]], select: COLUMNS, max: 500_000 });
  const out = { upTo: since, ends, replays: [...(known?.replays ?? [])], lost: known?.lost ?? 0 };
  let asked = 0;
  for (const [coin, seen] of Map.groupBy(rows.filter((r) => r.address && Number(r.price_usd) > 0), (r) => `${r.chain}:${r.address}`)) {
    for (const [i, r] of seen.entries()) {
      if (r.ts > until) break;
      const t = Date.parse(r.ts);
      if (ends[coin] > t || scoutProblem(asPair(r))) continue;
      let end = followReadings(Number(r.price_usd), t, seen.slice(i + 1, i + 200));
      if (!end && r.pair_address && asked < max) {
        if (asked++) await new Promise((ok) => setTimeout(ok, gapMs));
        end = follow(Number(r.price_usd), t, await barsOf(r).catch((err) => (console.warn("[scout]", err.message), [])), SCOUT);
      }
      ends[coin] = end?.end ?? t + SCOUT_MS;
      if (end) out.replays.push({ coin, t, end: end.end, ret: Number(end.ret.toFixed(6)), x: onchainInputs(asPair(r), { btc: btc(t), mood: moodAt(t) }) });
      else out.lost++;
    }
  }
  // Everything up to here has been followed. Later readings are read again next time.
  out.upTo = until > since ? until : since;
  out.ends = Object.fromEntries(Object.entries(ends).filter(([, e]) => e > Date.parse(out.upTo)));
  out.replays = out.replays.sort((a, b) => a.t - b.t).slice(-40_000);
  return out;
}

const hourly = (r) => poolHours(r, Date.parse(r.ts) + HOLD_MS + HOUR, HOLD_MS / HOUR + 2);

async function poolHours(r, until, limit) {
  const url = `https://api.geckoterminal.com/api/v2/networks/${NETWORK[r.chain] ?? r.chain}/pools/${r.pair_address}/ohlcv/hour?limit=${limit}&before_timestamp=${Math.floor(until / 1000)}&currency=usd&token=${r.address}`;
  for (let i = 0; ; i++) {
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (res.ok) return (await res.json()).data.attributes.ohlcv_list.sort((a, b) => a[0] - b[0]);
    if (res.status === 404) return [];
    if (i >= 3 || [400, 401].includes(res.status)) throw new Error(`geckoterminal: ${res.status}`); // 401: older than the free history
    await new Promise((ok) => setTimeout(ok, 20_000));
  }
}

/**
 * Hourly prices of one coin after a moment, found by its contract address. Hours
 * without a trade are filled with the last price. Empty when the coin was not
 * trading within six hours, or the past is too old for the free service.
 */
export async function barsAfter(address, at, hours, { gapMs = 6500 } = {}) {
  const res = await fetch(`https://api.dexscreener.com/latest/dex/tokens/${address}`, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`dexscreener: ${res.status}`);
  const mine = ((await res.json()).pairs ?? []).filter((p) => p.baseToken?.address?.toLowerCase() === address.toLowerCase());
  const pool = mine.sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0))[0];
  if (!pool) return [];
  await new Promise((ok) => setTimeout(ok, gapMs));
  const rows = (await poolHours({ chain: pool.chainId, pair_address: pool.pairAddress, address: pool.baseToken.address }, at + (hours + 3) * HOUR, hours + 4).catch((err) => {
    if (/: (401|400)$/.test(err.message)) return [];
    throw err;
  })).filter((b) => b[0] * 1000 >= at);
  if (!rows.length || rows[0][0] * 1000 - at > 6 * HOUR) return [];
  const out = [];
  const byHour = new Map(rows.map((b) => [b[0] * 1000, b]));
  for (let t = rows[0][0] * 1000; out.length < hours; t += HOUR) {
    const b = byHour.get(t);
    const last = out.at(-1)?.c;
    out.push(b ? { t, o: b[1], h: b[2], l: b[3], c: b[4] } : { t, o: last, h: last, l: last, c: last });
  }
  return out;
}

/**
 * @param known `{ upTo, replays }` from last time
 * @param btc   `(time) => Bitcoin's change over the day before`, as a percentage
 * @returns the same shape with the new replays added; `upTo` moves only past what was handled
 */
export async function replayOnchain(known, { btc = () => 0, moodAt = () => 0, barsOf = hourly, now = Date.now(), max = 250, gapMs = 6500 } = {}) {
  const out = { upTo: known?.upTo, replays: [...(known?.replays ?? [])] };
  const busy = new Map(out.replays.map((r) => [r.coin, r.end]));
  let asked = 0;
  let last = null; // one reading time covers many pools, so it is finished only when the next one starts
  let stopped = false;
  for (const r of await entries({ since: out.upTo, now })) {
    if (last && r.ts !== last) out.upTo = last;
    const [coin, t] = [`${r.chain}:${r.address}`, Date.parse(r.ts)];
    if (!(busy.get(coin) > t)) {
      if ((stopped = asked >= max)) break;
      if (asked++) await new Promise((ok) => setTimeout(ok, gapMs));
      let bars;
      try {
        bars = await barsOf(r);
      } catch (err) {
        console.warn("[onchain] stopped early:", err.message);
        stopped = true;
        break;
      }
      const end = follow(Number(r.price_usd), t, bars);
      busy.set(coin, end?.end ?? t + HOLD_MS);
      if (end) out.replays.push({ coin, t, end: end.end, ret: Number(end.ret.toFixed(6)), x: onchainInputs(asPair(r), { btc: btc(t), mood: moodAt(t) }) });
    }
    last = r.ts;
  }
  if (last && !stopped) out.upTo = last;
  out.replays = out.replays.slice(-20_000);
  return out;
}
