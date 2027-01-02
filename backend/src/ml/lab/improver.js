/**
 * Improves the strategies the app already uses, one change at a time.
 *
 * Every version differs from the one in use by a single step: one signal added
 * or dropped, another stop, target or holding time, or resting in some kinds of
 * market. So when a version does better, it is clear what made the difference.
 *
 * Tried on six years of 190 coins in January 2027 and left out, because no
 * strategy did reliably better with them on prices it had not seen: stops that
 * follow the price up, selling half at the target, buying by futures fees, and
 * favouring or avoiding new coins.
 *
 *   1. tries every single change on the first half of history
 *   2. the best three must beat the original on the next quarter, which they
 *      have never seen, and by enough that luck is unlikely
 *   3. the winner must make money and beat the original again on the last quarter
 *
 * A survivor is not put to work. It gets a trial on practice money beside the
 * original (`services/lab.js`), and replaces it only by doing better there too.
 */
import { isChoosy, replay } from "./build.js";
import { CONDITIONS, HOLDS, STOPS, TARGETS, conditionsClash, dice, validRule } from "./inventor.js";
import { isInvented } from "./strategies.js";

const DAY = 86_400_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
/** Signals added to a built-in strategy. More would leave too few purchases to judge. */
const MAX_ADDED = 2;
const says = (c) => CONDITIONS[c.is].say(c.value);
const nextTo = (list, v) => [list[list.indexOf(v) - 1], list[list.indexOf(v) + 1]].filter((x) => x !== undefined);

/** Every version one step away: `[{ params, change }]`, `change` being a sentence for people. */
export function neighbours(id, params) {
  const out = [];
  const add = (patch, change) => out.push({ params: { ...structuredClone(params), ...patch }, change });
  for (const v of nextTo(STOPS, params.stop)) add({ stop: v }, `It now ${v > params.stop ? "allows a deeper fall" : "gives up sooner"} before selling at a loss.`);
  for (const v of nextTo(TARGETS, params.target)) add({ target: v }, `It now aims for a ${v > params.target ? "bigger" : "smaller"} gain.`);
  for (const v of nextTo(HOLDS, params.maxBars)) add({ maxBars: v }, `It now holds for ${Math.round(v / 6)} ${v === 6 ? "day" : "days"} at most.`);
  add({ market: !params.market }, params.market ? "It now also buys while Bitcoin is falling." : "It now buys only while Bitcoin is rising.");

  if (params.state) add({ state: undefined }, "It now buys in every kind of market.");
  for (const state of ["rising", "flat", "falling"]) if (state !== params.state) add({ state }, `It now rests unless the market is ${state}.`);

  const invented = isInvented(id);
  const key = invented ? "when" : "and";
  const have = params[key] ?? [];
  for (const c of have) add({ [key]: have.filter((x) => x !== c) }, `It no longer waits until ${says(c)}.`);
  if (have.length < (invented ? 4 : MAX_ADDED)) {
    for (const [is, { values }] of Object.entries(CONDITIONS)) {
      if (have.some((c) => c.is === is || conditionsClash(c.is, is))) continue;
      for (const value of values) add({ [key]: [...have, { is, value }] }, `It now also waits until ${says({ is, value })}.`);
    }
  }
  return invented ? out.filter((o) => validRule(o.params)) : out;
}

/** Trades as `[day, average]`. Coins move together, so a day counts once. */
function daily(trades) {
  const by = new Map();
  for (const r of trades) {
    const d = by.get(Math.floor(r.t / DAY)) ?? [0, 0];
    d[0] += r.ret;
    d[1]++;
    by.set(Math.floor(r.t / DAY), d);
  }
  return [...by].map(([day, [sum, n]]) => [day, sum / n]);
}

/**
 * How sure is it that `a` earns more per trading day than `b`? Draws whole weeks
 * at random, the same ones for both, because good and bad weeks hit both alike.
 */
export function surer(a, b, seed = 1, rounds = 1000) {
  const weeks = new Map();
  const note = (rows, k) => {
    for (const [day, x] of rows) {
      const w = weeks.get(Math.floor(day / 7)) ?? [0, 0, 0, 0];
      w[k] += x;
      w[k + 1]++;
      weeks.set(Math.floor(day / 7), w);
    }
  };
  note(a, 0);
  note(b, 2);
  const list = [...weeks.values()];
  if (list.length < 8 || !a.length || !b.length) return 0;
  const rand = dice(seed);
  let better = 0;
  for (let i = 0; i < rounds; i++) {
    const s = [0, 0, 0, 0];
    for (let k = 0; k < list.length; k++) {
      const w = list[Math.floor(rand() * list.length)];
      for (let j = 0; j < 4; j++) s[j] += w[j];
    }
    if (s[1] && s[3] && s[0] / s[1] > s[2] / s[3]) better++;
  }
  return better / rounds;
}

export const IMPROVE = { finalists: 3, sure: 0.9, minDays: 60, minLaterDays: 20 };

/**
 * @param coins   `[{ c, ctx }]`: each coin's series and what `replay` needs
 * @param cuts    `{ cutA, cutB }`, the ends of the first half and the third quarter
 * @param current `{ strategy: params }`, the versions in use
 * @param budgetMs shared out evenly, so a slow strategy cannot use up everyone's time
 * @returns `{ tried, better: { strategy: { params, change, record } } }`
 */
export function improve(coins, { cutA, cutB }, current, { size = IMPROVE, budgetMs = Infinity, log = () => {} } = {}) {
  const out = { tried: 0, better: {} };
  const ids = Object.keys(current).filter((id) => !isChoosy(id)); // those have no rule to change, only a model
  for (const id of ids) {
    const started = Date.now();
    const run = (params, from, to) => daily(coins.flatMap(({ c, ctx }) => (c.t[0] > to ? [] : replay(id, params, c, { ...ctx, inputs: false, from, until: to }).filter((r) => r.end <= to))));
    const avg = (d) => mean(d.map(([, x]) => x));
    const base = run(current[id], -Infinity, cutA);
    if (base.length < size.minDays) continue;
    const scored = [];
    // Scattered, so that running out of time does not always drop the same changes.
    for (const n of neighbours(id, current[id]).map((x, i) => [(i * 7919) % 10_007, x]).sort((a, b) => a[0] - b[0]).map(([, x]) => x)) {
      if (Date.now() - started > budgetMs / ids.length) break;
      out.tried++;
      const d = run(n.params, -Infinity, cutA);
      if (d.length >= size.minDays && avg(d) > avg(base)) scored.push({ ...n, early: avg(d), lead: surer(d, base, 1, 300) });
    }
    const finalists = scored.sort((a, b) => b.lead - a.lead || b.early - a.early).slice(0, size.finalists);
    const middle = run(current[id], cutA, cutB);
    const need = 1 - (1 - size.sure) / Math.max(1, finalists.length);
    const passed = finalists.map((f) => {
      const d = run(f.params, cutA, cutB);
      return { ...f, middle: avg(d), sure: d.length >= size.minLaterDays && avg(d) > 0 ? surer(d, middle) : 0 };
    }).filter((f) => f.sure >= need).sort((a, b) => b.sure - a.sure);
    // Only the best one sees the last quarter. Trying the next after a failure would be choosing by it.
    const [best] = passed;
    let won = false;
    if (best) {
      const [late, lateBase] = [run(best.params, cutB, Infinity), run(current[id], cutB, Infinity)];
      won = late.length >= size.minLaterDays && avg(late) > 0 && avg(late) > avg(lateBase);
      if (won) {
        out.better[id] = {
          params: { ...best.params, changes: [...(current[id].changes ?? []), best.change].slice(-6) },
          change: best.change,
          record: { early: [avg(base), best.early], middle: [avg(middle), best.middle], last: [avg(lateBase), avg(late)], sure: best.sure },
        };
      }
    }
    log(`improver: ${id}: ${scored.length} changes looked better at first, ${passed.length} of ${finalists.length} on unseen prices${best ? `, the best ${won ? "also passed" : "then failed"} the last test` : ""}`);
  }
  return out;
}
