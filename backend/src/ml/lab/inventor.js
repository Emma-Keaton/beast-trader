/**
 * Writes new strategies.
 *
 * A strategy here is data, never code: two to four conditions from the list
 * below, plus when to sell. So whatever writes one, this search or a language
 * model, can only ever describe a purchase the app knows how to test and make.
 *
 *   1. writes hundreds of rules and keeps changing and mixing the best, on the
 *      first half of history
 *   2. checks the best ten on the next quarter, which they have never seen. The
 *      more rules are checked, the stronger the proof each one needs
 *   3. the winners must also make money on the last quarter, used only once per run
 *
 * Trying many ideas always finds some that were merely lucky. That is why most
 * runs are expected to add nothing, and why a survivor still starts on practice
 * money with a record of zero.
 */
import { createHash } from "node:crypto";
import { certainty } from "./record.js";
import { replay } from "./build.js";

/** Each condition: the values it may take, and how it reads to a person. */
export const CONDITIONS = {
  above_average: { values: [20, 50, 100, 200], say: (v) => `its price is above its average of the last ${days(v)}` },
  below_average: { values: [20, 50, 100], say: (v) => `its price is below its average of the last ${days(v)}` },
  new_high: { values: [10, 20, 40, 80], say: (v) => `it reaches its highest price in ${days(v)}` },
  new_low: { values: [10, 20, 40], say: (v) => `it touches its lowest price in ${days(v)}` },
  rose: { values: [3, 6, 10, 15], say: (v) => `it rose more than ${v}% in a day` },
  fell: { values: [3, 6, 10, 15], say: (v) => `it fell more than ${v}% in a day` },
  week_up: { values: [5, 10, 20], say: (v) => `it is up more than ${v}% in a week` },
  week_down: { values: [5, 10, 20], say: (v) => `it is down more than ${v}% in a week` },
  busy: { values: [1.5, 2, 3], say: (v) => `${v} times its usual amount is being traded` },
  quiet: { values: [0.5, 0.7], say: () => "little of it is being traded" },
  oversold: { values: [25, 30, 35, 40], say: () => "it has been sold heavily" },
  strong: { values: [55, 60, 70], say: () => "buyers have been in control" },
  closes_high: { values: [0.7, 0.85], say: () => "it ends the last four hours near the top" },
  closes_low: { values: [0.15, 0.3], say: () => "it ends the last four hours near the bottom" },
  calm: { values: [0.015, 0.025], say: () => "its price has been calm" },
  wild: { values: [0.03, 0.05], say: () => "its price has been swinging a lot" },
  // Read from `indicators.js`. Where a condition has nothing to set, its value is 1.
  turning_up: { values: [1], say: () => "its short-term trend is turning up (MACD)" },
  averages_up: { values: [50, 200], say: (v) => `its 3-day average is above its ${days(v)} average` },
  trending: { values: [20, 25, 35], say: () => "it is in a clear upward trend (ADX)" },
  above_trail: { values: [2, 3], say: () => "its price is above its trailing line (Supertrend)" },
  dots_below: { values: [1], say: () => "its price is being led upward (parabolic SAR)" },
  far_below: { values: [1.5, 2, 2.5], say: () => "its price is unusually far below its 3-day average (Bollinger)" },
  far_above: { values: [1, 2], say: () => "its price breaks far above its 3-day average (Bollinger)" },
  squeezed: { values: [1.5, 2], say: () => "its price has been squeezed into a narrow range" },
  low_turn: { values: [20, 30, 50], say: () => "it turns up from the bottom of its range (stochastic)" },
  stretched_down: { values: [100, 200], say: () => "its price is stretched far down (CCI)" },
  money_left: { values: [20, 30], say: () => "money has been leaving it (MFI)" },
  panic: { values: [5, 10, 20], say: () => "it was sold in a short panic" },
  above_paid: { values: [42, 180], say: (v) => `its price is above what buyers paid over ${days(v)}` },
  below_paid: { values: [42, 180], say: (v) => `its price is below what buyers paid over ${days(v)}` },
  speeding_up: { values: [1], say: () => "its rise is speeding up" },
  rising_run: { values: [2, 4], say: (v) => `it has risen steadily for ${v * 4} hours` },
  tired_sellers: { values: [9], say: () => "sellers look tired after a long fall" },
  hammer: { values: [2], say: () => "it fell and was bought straight back up" },
  burst: { values: [1, 2], say: () => "it jumps much more than usual in four hours" },
  day_break: { values: [0.5, 0.7], say: () => "it breaks out of its recent daily range" },
  trade_against: { values: [0.3, 0.6], say: () => "it is traded more the lower it goes" },
};
function days(bars) {
  const d = Math.round((bars * 4) / 24);
  return d <= 1 ? "day" : `${d} days`;
}
const IDS = Object.keys(CONDITIONS);
export const STOPS = [1.5, 2, 2.5, 3];
export const TARGETS = [1.5, 2, 3, 4, 6];
export const HOLDS = [6, 12, 18, 30, 42];
/** Pairs that say the same thing, or can never both be true. */
const CLASH = [["above_average", "below_average"], ["new_high", "new_low"], ["rose", "fell"], ["week_up", "week_down"], ["busy", "quiet"], ["oversold", "strong"], ["closes_high", "closes_low"], ["calm", "wild"], ["above_paid", "below_paid"], ["far_below", "far_above"]];

export const conditionsClash = (x, y) => CLASH.some((p) => p.includes(x) && p.includes(y));

/** Only what this file could have written itself. Returns a clean copy, or null. */
export function validRule(r) {
  const when = Array.isArray(r?.when) ? r.when.map((c) => ({ is: String(c?.is), value: Number(c?.value) })) : [];
  const ids = when.map((c) => c.is);
  if (when.length < 2 || when.length > 4 || new Set(ids).size !== ids.length) return null;
  if (!when.every((c) => Object.hasOwn(CONDITIONS, c.is) && CONDITIONS[c.is].values.includes(c.value))) return null;
  if (CLASH.some(([a, b]) => ids.includes(a) && ids.includes(b))) return null;
  const [stop, target, maxBars] = [Number(r.stop), Number(r.target), Number(r.maxBars)];
  if (!STOPS.includes(stop) || !TARGETS.includes(target) || !HOLDS.includes(maxBars)) return null;
  return { when: when.sort((a, b) => IDS.indexOf(a.is) - IDS.indexOf(b.is)), stop, target, maxBars, market: r.market === true };
}

export const ruleId = (r) => `ai_${createHash("sha256").update(JSON.stringify(validRule(r))).digest("hex").slice(0, 10)}`;

const MOOD = [["new_high", "Breakout"], ["day_break", "Breakout"], ["far_above", "Breakout"], ["burst", "Jump"], ["hammer", "Rebound"], ["low_turn", "Rebound"], ["panic", "Panic"], ["tired_sellers", "Turnaround"], ["far_below", "Bounce"], ["stretched_down", "Bounce"], ["money_left", "Bounce"], ["new_low", "Bottom"], ["oversold", "Rebound"], ["fell", "Dip"], ["week_down", "Comeback"], ["rose", "Momentum"], ["week_up", "Climber"], ["strong", "Strength"], ["below_average", "Bargain"], ["above_average", "Uptrend"], ["trending", "Trend"], ["above_trail", "Trend"], ["dots_below", "Trend"], ["averages_up", "Trend"], ["turning_up", "Turn"], ["speeding_up", "Turn"], ["rising_run", "Climber"], ["below_paid", "Bargain"], ["above_paid", "Uptrend"]];
const STYLE = [["busy", "Busy"], ["quiet", "Quiet"], ["calm", "Calm"], ["wild", "Wild"], ["closes_high", "Strong-finish"], ["closes_low", "Weak-finish"], ["squeezed", "Squeezed"], ["trade_against", "Contrary"]];
/** A name people can tell apart, kept when the rule is later improved (`id`), and a sentence that says exactly what it does. */
export function describe(r, id = ruleId(r)) {
  const has = (list) => list.find(([id]) => r.when.some((c) => c.is === id))?.[1];
  const words = r.when.map((c) => CONDITIONS[c.is].say(c.value));
  const list = words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : words[0];
  return {
    name: `${[has(STYLE), has(MOOD) ?? "Pattern"].filter(Boolean).join(" ")} ${id.slice(3, 5).toUpperCase()}`,
    plain: `Buys a coin when ${list}${r.market ? ", but only while Bitcoin is rising" : ""}. Holds it for ${days(r.maxBars) === "day" ? "a day" : days(r.maxBars)} at most.`,
  };
}

/* ── writing ──────────────────────────────────────────────────────────────── */

/** Repeatable, so a run can be checked afterwards. */
export function dice(seed) {
  let x = seed >>> 0;
  return () => {
    x = (x + 0x6d2b79f5) >>> 0;
    let t = Math.imul(x ^ (x >>> 15), 1 | x);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (rand, list) => list[Math.floor(rand() * list.length)];
const condition = (rand, id = pick(rand, IDS)) => ({ is: id, value: pick(rand, CONDITIONS[id].values) });

function write(rand) {
  for (;;) {
    const r = validRule({ when: Array.from({ length: 2 + Math.floor(rand() * 2) }, () => condition(rand)), stop: pick(rand, STOPS), target: pick(rand, TARGETS), maxBars: pick(rand, HOLDS), market: rand() < 0.5 });
    if (r) return r;
  }
}
/** A small change to one rule, or a mix of two. */
function vary(rand, a, b) {
  for (let i = 0; i < 20; i++) {
    const r = { ...structuredClone(a) };
    const what = rand();
    if (what < 0.3) r.when = [...r.when, ...b.when].sort(() => rand() - 0.5).slice(0, 2 + Math.floor(rand() * 2));
    else if (what < 0.55) r.when[Math.floor(rand() * r.when.length)] = condition(rand);
    else if (what < 0.65) r.when.push(condition(rand));
    else if (what < 0.75) r.market = !r.market;
    else Object.assign(r, { stop: pick(rand, STOPS), target: pick(rand, TARGETS), maxBars: pick(rand, HOLDS) });
    const ok = validRule(r);
    if (ok && ruleId(ok) !== ruleId(a)) return ok;
  }
  return write(rand);
}

/* ── testing ──────────────────────────────────────────────────────────────── */

const DAY = 86_400_000;
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
/** Coins move together, so a day counts once however many were bought on it. */
function daily(trades) {
  const by = new Map();
  for (const r of trades) {
    const k = Math.floor(r.t / DAY);
    const d = by.get(k) ?? [0, 0];
    d[0] += r.ret;
    d[1]++;
    by.set(k, d);
  }
  return [...by.values()].map(([s, n]) => s / n);
}
const lowEnd = (xs) => {
  const m = mean(xs);
  return m - Math.sqrt(mean(xs.map((x) => (x - m) ** 2)) / xs.length);
};
const MIN_DAYS = 60;

/** Ideas from outside tried per run. Each is one more chance to be fooled by luck. */
const MAX_IDEAS = 150;
export const INVENT = { first: 160, rounds: 4, each: 80, finalists: 10, sure: 0.95, keep: 2 };

/**
 * @param coins  `[{ c, ctx }]`: each coin's series and what `replay` needs
 * @param cuts   `{ cutA, cutB }`, the ends of the first half and the third quarter
 * @param known  ids already in the app, so the same rule is not written twice
 * @param ideas  rules from `library.js` and a language model, tested exactly like the rest
 * @param budgetMs stops writing when the time is up; what was tried is still judged
 * @returns `{ tried, checked, made: [{ id, rule, name, plain, record }] }`
 */
export function invent(coins, { cutA, cutB }, { known = new Set(), ideas = [], seed = 1, size = INVENT, budgetMs = Infinity, log = () => {} } = {}) {
  const started = Date.now();
  const rand = dice(seed);
  const run = (rule, from, to) => coins.flatMap(({ c, ctx }) => (c.t[0] > to ? [] : replay(ruleId(rule), rule, c, { ...ctx, inputs: false, from, until: to }).filter((r) => r.end <= to)));
  const tried = new Map();
  const attempt = (rule) => {
    const id = ruleId(rule);
    if (tried.has(id) || known.has(id) || Date.now() - started > budgetMs) return;
    const d = daily(run(rule, -Infinity, cutA));
    tried.set(id, { id, rule, score: d.length >= MIN_DAYS ? lowEnd(d) : -Infinity });
  };
  const best = (n) => [...tried.values()].filter((t) => Number.isFinite(t.score)).sort((a, b) => b.score - a.score).slice(0, n);

  const given = ideas.map(validRule).filter(Boolean).slice(0, MAX_IDEAS);
  for (const i of given) attempt(i);
  for (let i = 0; i < size.first; i++) attempt(write(rand));
  for (let round = 0; round < size.rounds; round++) {
    const top = best(20);
    if (!top.length) break;
    for (let i = 0; i < size.each; i++) attempt(vary(rand, pick(rand, top).rule, pick(rand, top).rule));
    log(`inventor: ${tried.size} rules tried, best early score ${(best(1)[0].score * 100).toFixed(3)}%`);
  }

  // Near copies of one good rule would fill every place, so each mix of conditions gets one.
  const finalists = [...new Map(best(200).filter((t) => t.score > 0).reverse().map((t) => [t.rule.when.map((c) => c.is).join(), t])).values()].sort((a, b) => b.score - a.score).slice(0, size.finalists);
  const made = [];
  const need = 1 - (1 - size.sure) / Math.max(1, finalists.length);
  const passed = finalists.map((t) => {
    const d = daily(run(t.rule, cutA, cutB));
    return { ...t, sure: d.length >= 30 ? (certainty(d) ?? 0) : 0, middle: mean(d) };
  }).filter((t) => t.sure >= need).sort((a, b) => b.sure - a.sure);
  for (const t of passed) {
    if (made.length >= size.keep) break;
    const late = run(t.rule, cutB, Infinity);
    const d = daily(late);
    if (d.length < 20 || !(mean(d) > 0) || !(mean(late.map((r) => r.ret)) > 0)) continue;
    made.push({ id: t.id, rule: t.rule, ...describe(t.rule), record: { early: t.score, middle: t.middle, sure: t.sure, last: mean(d), days: d.length } });
  }
  log(`inventor: ${tried.size} rules written, ${finalists.length} checked, ${passed.length} passed the second test, ${made.length} the third`);
  /** How each given idea did on the first half, so whoever wrote it can learn from that. */
  const scores = given.map((r) => tried.get(ruleId(r))).filter(Boolean).map(({ rule, score }) => ({ rule, score }));
  return { tried: tried.size, checked: finalists.length, passed: passed.length, made, given, scores };
}

/* ── ideas from a language model, when one is set up ──────────────────────── */

const LISTS = { stop: STOPS, target: TARGETS, maxBars: HOLDS };
const number = (list) => ({ type: "number", ...(list ? { enum: list } : {}) });
const IDEA_SCHEMA = {
  type: "object", additionalProperties: false, required: ["rules"],
  properties: {
    rules: {
      type: "array",
      items: {
        type: "object", additionalProperties: false, required: ["when", "stop", "target", "maxBars", "market"],
        properties: {
          when: { type: "array", items: { type: "object", additionalProperties: false, required: ["is", "value"], properties: { is: { type: "string", enum: IDS }, value: number() } } },
          ...Object.fromEntries(Object.entries(LISTS).map(([k, v]) => [k, number(v)])),
          market: { type: "boolean" },
        },
      },
    },
  },
};

/**
 * The question for a language model, in our own vocabulary. Only the list of
 * conditions and past scores are sent, never anything about users.
 */
export function ideaQuestion(past = []) {
  const vocabulary = Object.fromEntries(IDS.map((id) => [id, { means: CONDITIONS[id].say(CONDITIONS[id].values[0]), values: CONDITIONS[id].values }]));
  return {
    system: "You design buy-only spot crypto strategies on four-hour bars. You answer only with a JSON object.",
    user: `Write 12 different rules, each with a sound economic reason to still make money after 0.3% costs. Use 2 to 4 conditions per rule, each at most once, and only with these values (the meaning is shown for the first value): ${JSON.stringify(vocabulary)}. stop and target are in average four-hour ranges: stop one of ${STOPS}, target one of ${TARGETS}. maxBars is how many bars to hold at most, one of ${HOLDS}. market true buys only while Bitcoin is above its average.${past.length ? ` Earlier rules and how they did in tests. Learn from them, don't repeat them: ${JSON.stringify(past.slice(0, 20))}` : ""}`,
    schema: IDEA_SCHEMA,
    maxTokens: 12_000,
  };
}
/** Only rules this file could have written itself survive, whatever the model said. */
export const readIdeas = (data) => (Array.isArray(data?.rules) ? data.rules.slice(0, 40).map(validRule).filter(Boolean) : []);

/** Ask the app's own model, where the owner set one up for the weekly training. */
export async function askForIdeas({ baseUrl, apiKey, model }, past = [], fetchFn = fetch) {
  if (!baseUrl || !model) return [];
  const { system, user, maxTokens } = ideaQuestion(past);
  const res = await fetchFn(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
    body: JSON.stringify({
      model, max_tokens: maxTokens, response_format: { type: "json_object" },
      messages: [{ role: "system", content: system }, { role: "user", content: `${user} Shape: {"rules":[{"when":[{"is":"condition","value":number}],"stop":number,"target":number,"maxBars":number,"market":boolean}]}` }],
    }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok) throw new Error(`model endpoint ${res.status}`);
  const text = (await res.json())?.choices?.[0]?.message?.content ?? "";
  return readIdeas(JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)));
}
