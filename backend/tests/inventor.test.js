import test from "node:test";
import assert from "node:assert/strict";
import { replay } from "../src/ml/lab/build.js";
import { CONDITIONS, askForIdeas, describe, dice, invent, ruleId, validRule } from "../src/ml/lab/inventor.js";
import { judge } from "../src/ml/lab/record.js";
import { BAR_MS, CHECK_IDS, WARMUP, isInvented, series, strategyOf } from "../src/ml/lab/strategies.js";
import { buildWide, inventWide } from "../src/ml/lab/wide.js";
import { LIBRARY } from "../src/ml/lab/library.js";
import { MAX_INVENTED, adopt, followed, forget, learn, practiceOf, standings } from "../src/services/lab.js";
import { findRows, insertRow, loadState, saveState, updateWhere } from "../src/store.js";

const RULE = { when: [{ is: "rose", value: 3 }, { is: "busy", value: 2 }], stop: 2, target: 3, maxBars: 12, market: false };
const DIP = { when: [{ is: "fell", value: 3 }, { is: "closes_low", value: 0.3 }], stop: 3, target: 3, maxBars: 6, market: false };

/** Prices over years. With `edge`, every sharp fall is followed by a rise, which is a pattern worth finding. Without, they are pure chance. */
function prices(seed, n, edge) {
  const rand = dice(seed);
  const d = { t: [], o: [], h: [], l: [], c: [], v: [], funding: [] };
  let c = 100;
  let back = 0;
  for (let i = 0; i < n; i++) {
    const o = c;
    let move = (rand() + rand() + rand() - 1.5) * 0.02;
    if (edge && rand() > 0.97) { move -= 0.07; back = 5; } else if (back > 0) { move += 0.02; back--; }
    c = o * (1 + move);
    d.t.push(Date.UTC(2021, 0, 1) + i * BAR_MS); d.o.push(o); d.c.push(c);
    d.h.push(Math.max(o, c) * (1 + rand() * 0.003)); d.l.push(Math.min(o, c) * (1 - rand() * 0.003)); d.v.push(1e6 * (0.6 + rand()));
  }
  return d;
}
const dataset = (edge) => ({ id: "t", months: [], coins: Object.fromEntries(["BTC", "AAA", "BBB", "CCC"].map((s, i) => [s, prices(i * 7919 + 17, 5000, edge)])) });
const SMALL = { first: 50, rounds: 2, each: 30, finalists: 10, sure: 0.95, keep: 2 };

test("only rules from the fixed list are accepted, whoever wrote them", () => {
  assert.ok(validRule(RULE));
  assert.deepEqual(Object.keys(CONDITIONS).sort(), [...CHECK_IDS].sort(), "every condition can be checked");
  const bad = [
    null, {}, { ...RULE, when: [RULE.when[0]] }, { ...RULE, stop: 99 }, { ...RULE, maxBars: 1e9 }, { ...RULE, when: [RULE.when[0], RULE.when[0]] },
    { ...RULE, when: [{ is: "constructor", value: 1 }, RULE.when[0]] }, { ...RULE, when: [{ is: "rose", value: "process.exit()" }, RULE.when[1]] },
    { ...RULE, when: [{ is: "rose", value: 3 }, { is: "fell", value: 3 }] },
  ];
  for (const r of bad) assert.equal(validRule(r), null, JSON.stringify(r));
  assert.ok(!("code" in validRule({ ...RULE, code: "x" })));
  assert.equal(ruleId(RULE), ruleId({ ...RULE, when: [...RULE.when].reverse() }), "order does not make a new rule");
  assert.ok(isInvented(ruleId(RULE)) && !isInvented("ai_x") && strategyOf("constructor") === undefined);
});

test("a rule reads as a sentence", () => {
  const { name, plain } = describe(validRule(RULE));
  assert.match(name, /^Busy Momentum [0-9A-F]{2}$/);
  assert.equal(plain, "Buys a coin when it rose more than 3% in a day and 2 times its usual amount is being traded. Holds it for 2 days at most.");
});

test("a rule never sees later bars, and is bought once per move", () => {
  const d = prices(5, 1200, true);
  const bars = d.t.map((t, i) => ({ t, o: d.o[i], h: d.h[i], l: d.l[i], c: d.c[i], v: d.v[i] }));
  const run = (n) => replay(ruleId(DIP), DIP, series(bars.slice(0, n)), { inputs: false }).filter((r) => r.end < bars[900].t);
  assert.ok(run(1200).length > 3);
  assert.deepEqual(run(1200).map((r) => [r.t, r.ret]), run(1000).map((r) => [r.t, r.ret]));
  assert.ok(run(1200).every((r) => r.t >= bars[WARMUP].t));
});

test("every condition happens sometimes, never sees later bars, and reads the same from the 260 bars the live app loads", () => {
  const d = prices(11, 1500, true);
  const bars = d.t.map((t, i) => ({ t, o: d.o[i], h: d.h[i], l: d.l[i], c: d.c[i], v: d.v[i] }));
  const all = series(bars);
  const read = (c, is, value) => {
    strategyOf("ai_0000000000").enter(c, c.n - 1, { when: [{ is, value }] });
    return c.once(`is:${is}:${value}`, () => assert.fail("not worked out"));
  };
  const ends = [700, 901, 1222, 1400].map((end) => [end, series(bars.slice(end - 259, end + 1))]);
  for (const is of CHECK_IDS) {
    let hits = 0;
    for (const value of CONDITIONS[is].values) {
      const whole = read(all, is, value);
      hits += whole.reduce((s, x) => s + x, 0);
      for (const [end, part] of ends) assert.equal(read(part, is, value)[259], whole[end], `${is} ${value} at ${end}`);
    }
    // Made-up prices have no quiet spells, squeezes or runs of every kind.
    if (!["calm", "wild", "squeezed", "trade_against"].includes(is)) assert.ok(hits > 0, `${is} never happens`);
  }
});

test("the search finds a real pattern, and adds nothing when there is none", () => {
  const found = inventWide(dataset(true), { core: ["BTC", "AAA"], seed: 3, size: SMALL });
  assert.ok(found.made.length >= 1, JSON.stringify(found));
  assert.ok(found.made.every((m) => m.id === ruleId(m.rule) && m.record.last > 0));
  const again = inventWide(dataset(true), { core: ["BTC", "AAA"], seed: 3, size: SMALL, known: new Set(found.made.map((m) => m.id)) });
  assert.ok(!again.made.some((m) => found.made.some((f) => f.id === m.id)), "not written twice");
  assert.deepEqual(inventWide(dataset(false), { core: ["BTC", "AAA"], seed: 3, size: SMALL }).made, []);
  assert.equal(invent([], { cutA: 0, cutB: 0 }, { size: SMALL }).made.length, 0);
});

test("a language model can only suggest rules from the list", async () => {
  const answer = (content) => async () => ({ ok: true, json: async () => ({ choices: [{ message: { content } }] }) });
  const llm = { baseUrl: "https://model.test", model: "m" };
  assert.deepEqual(await askForIdeas({}), []);
  const ideas = await askForIdeas(llm, [], answer(`\`\`\`json\n${JSON.stringify({ rules: [RULE, { ...RULE, stop: 50 }, "rm -rf"] })}\n\`\`\``));
  assert.deepEqual(ideas, [validRule(RULE)]);
  await assert.rejects(askForIdeas(llm, [], answer("sorry")));
});

test("good past results can't vouch for a strategy that was picked for them", () => {
  const heldOut = Array.from({ length: 300 }, (_, i) => (i % 3 ? 0.02 : -0.01));
  const practice = Array.from({ length: 31 }, (_, i) => ({ return_pct: i % 2 ? 0.024 : -0.018, settled_at: new Date(Date.UTC(2026, 0, 1 + i)).toISOString(), opened_at: new Date(Date.UTC(2026, 0, 1 + i)).toISOString() }));
  assert.equal(judge({ practice, heldOut }).level, "proven");
  assert.notEqual(judge({ practice, heldOut, chosen: true }).level, "proven");
});

/** Other tests check what happens without weekly training. */
const keepWeekly = async (run) => {
  const before = await loadState("weekly_training");
  await run();
  await saveState("weekly_training", before);
};

test("new strategies start on practice, are rebuilt weekly, and leave when they lose", async () => {
  const id = ruleId(DIP);
  const built = buildWide([id], dataset(true), { core: ["BTC", "AAA"], rules: { [id]: validRule(DIP) } })[id];
  assert.ok(built.model && built.backtest.returns.length > 0);
  const made = { [id]: built };
  const first = await adopt({ ...made, ai_0000000000: built });
  assert.deepEqual([first.added.length, first.retired.length], [1, 0], "an id that does not match its rule is refused");
  const mine = async () => (await standings()).find((s) => s.id === id);
  let s = await mine();
  assert.deepEqual([s.by_ai, s.name, s.level === "proven"], [true, describe(validRule(DIP)).name, false]);
  assert.ok((await followed({})).some((x) => x.id === id) || s.level === "weak");
  assert.deepEqual(await practiceOf(id), []);

  let report;
  await keepWeekly(async () => { report = await learn({ built: made }); });
  assert.ok(report[id], "the weekly version goes on trial");
  const [v] = await findRows("strategy_versions", { strategy: id, status: "active" });
  for (let i = 0; i < 20; i++) {
    const at = new Date(Date.now() - (21 - i) * 86_400_000).toISOString();
    await insertRow("lab_trades", { strategy: id, version_id: v.id, symbol: "AAA", chain: "cex", venue: "cex", entry_price: 1, status: "settled", return_pct: -0.01, bar_at: at, opened_at: at, settled_at: at });
  }
  const end = await adopt({});
  assert.equal(end.retired.length, 1);
  forget();
  assert.equal(await mine(), undefined);
  assert.equal((await findRows("strategy_versions", { strategy: id })).filter((x) => x.status !== "retired").length, 0);
  assert.equal((await adopt(made)).added.length, 0, "no second chance");
});

test("only a few run at once", async () => {
  const rules = [1.5, 2, 2.5, 3].flatMap((stop) => [1.5, 2].map((target) => validRule({ ...RULE, stop, target })));
  const r = await adopt(Object.fromEntries(rules.map((params) => [ruleId(params), { params, model: null, threshold: 0, backtest: { returns: [] } }])));
  assert.deepEqual([r.added.length, r.full], [MAX_INVENTED, rules.length - MAX_INVENTED]);
  for (const p of rules) await updateWhere("strategy_versions", { strategy: ruleId(p), status: "active" }, { status: "retired" });
  forget();
});

test("every idea in the library is one the app can test, and no two are the same", () => {
  assert.ok(LIBRARY.every((r) => validRule(r) && r.from));
  assert.equal(new Set(LIBRARY.map(ruleId)).size, LIBRARY.length);
});
