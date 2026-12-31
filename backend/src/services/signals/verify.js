/**
 * Would following a source have made money? Every past call is traded the way
 * the app would have: at the first price after the post, out at its stop, its
 * first target or after three days, after costs.
 */
import { certainty } from "../../ml/lab/record.js";
import { interpret } from "./interpret.js";
import { stillValid } from "./pipeline.js";
import { tipOutcome } from "./hindsight.js";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export const HOLD_HOURS = 72;
/** What a source's past must show before the app suggests it. */
export const NEEDS = { calls: 30, days: 20, certainty: 0.9 };

/** The calls in a list of posts, one per coin and direction per day. */
export async function callsIn(posts) {
  const out = [];
  const last = new Map();
  for (const p of posts) {
    const s = await interpret(p.text, { useModel: false });
    if (s.kind !== "trade" || !s.symbol || !s.side) continue;
    const at = Date.parse(p.at);
    const key = `${s.symbol}:${s.side}`;
    if (at - (last.get(key) ?? 0) < DAY) continue;
    last.set(key, at);
    out.push({ at, symbol: s.symbol, side: s.side, structured: s });
  }
  return out;
}

/** Result of one call, or null when the app would not have taken it or prices are missing. */
export function follow(call, bars, hold = HOLD_HOURS) {
  if (!bars?.length) return null;
  const i = Math.ceil((call.at - bars[0].t) / HOUR);
  // Months are joined, so a gap only shifts the guess; search on from there.
  let first = Math.max(0, Math.min(i, bars.length - 1));
  while (first > 0 && bars[first - 1].t >= call.at) first--;
  while (first < bars.length && bars[first].t < call.at) first++;
  const bar = bars[first];
  if (!bar || stillValid(call.structured, bar.o)) return null;
  return tipOutcome({ created_at: new Date(call.at).toISOString(), side: call.side, structured: call.structured }, bars.slice(first, first + hold), { barMs: HOUR, hold, venue: call.structured.address ? "dex" : "cex" });
}

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);

/** `results` is `[{ at, ret }]`. Calls made on one day rise and fall together, so days are what is counted. */
export function scoreOf(results) {
  const days = new Map();
  for (const r of results) {
    const d = Math.floor(r.at / DAY);
    days.set(d, [...(days.get(d) ?? []), r.ret]);
  }
  const daily = [...days.values()].map(mean);
  const round = (x, n = 4) => (x === null ? null : Number(x.toFixed(n)));
  return {
    calls: results.length,
    days: daily.length,
    won: round(results.length ? results.filter((r) => r.ret > 0).length / results.length : null, 3),
    average: round(mean(results.map((r) => r.ret))),
    certainty: round(certainty(daily), 3),
  };
}

/**
 * Good in the earlier part AND still good in the later part. One of the two
 * alone is easy to reach by luck when many sources are tried.
 */
export function judgeSource(results, { from, to }) {
  const cut = from + ((to - from) * 2) / 3;
  const all = scoreOf(results);
  const early = scoreOf(results.filter((r) => r.at < cut));
  const late = scoreOf(results.filter((r) => r.at >= cut));
  const verdict =
    all.calls < NEEDS.calls || all.days < NEEDS.days || early.calls < 10 || late.calls < 10 ? "unproven"
    : all.average > 0 && all.certainty >= NEEDS.certainty && early.average > 0 && late.average > 0 ? "good"
    : all.average <= 0 ? "loses"
    : "unproven";
  return { verdict, ...all, early, late };
}
