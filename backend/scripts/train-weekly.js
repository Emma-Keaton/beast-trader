/**
 * The weekly training, run by GitHub (see .github/workflows/train.yml).
 *
 *   1. brings the price history of every coin up to date
 *   2. replays the on-chain readings the app collected
 *   3. writes new strategies of its own and keeps the few that pass three tests
 *      (src/ml/lab/inventor.js), tries every single change to the strategies in
 *      use (src/ml/lab/improver.js), then rebuilds every strategy from that
 *      history and all practice trades
 *   4. checks how every known tip source did over the past year
 *   5. trains the referee on everybody's finished trades (src/services/lessons.js)
 *      and saves what the app reads (src/services/brain.js)
 *   6. puts each new version on trial in the app, where it trades on paper and
 *      replaces the one in use only by doing better
 *
 *   npm run train:weekly              everything
 *   npm run train:weekly -- --check   steps 1 and 3 only, changes nothing
 *   ... --from 2025-06      only recent months, for a quick try
 *   ... --trades <folder>             also writes every trade as CSV, for your own tools
 */
import fs from "node:fs";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { config, usingSupabase } from "../src/config.js";
import { FIRST_MONTH, load, update } from "../src/ml/data/archive.js";
import { fetchStored, store, stored } from "../src/ml/data/vault.js";
import { build, isChoosy } from "../src/ml/lab/build.js";
import { askForIdeas, describe, ruleId } from "../src/ml/lab/inventor.js";
import { LIBRARY } from "../src/ml/lab/library.js";
import { FEATURES, STRATEGIES, STRATEGY_IDS, isInvented, series } from "../src/ml/lab/strategies.js";
import { buildWide, improveWide, inventWide, stretches, testbed } from "../src/ml/lab/wide.js";
import { UNIVERSE, closedBars, moodHistory } from "../src/services/bars.js";

const args = process.argv.slice(2);
const check = args.includes("--check");
const tradesDir = args.includes("--trades") ? args[args.indexOf("--trades") + 1] : null;
const from = args.includes("--from") ? args[args.indexOf("--from") + 1] : FIRST_MONTH;
const started = Date.now();
const log = (m) => console.log(`${String(Math.round((Date.now() - started) / 1000)).padStart(5)}s  ${m}`);
if (!check && !usingSupabase) {
  console.error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are needed. Use --check to train without saving.");
  process.exit(1);
}

const dir = path.join(config.dataDir, "training");
fs.mkdirSync(dir, { recursive: true });
const isMonth = (f) => /^prices-.*\.gz$/.test(f) || f === "coins.json";
let kept = new Set();
if (!check) {
  kept = new Set((await stored()).filter(isMonth));
  for (const f of kept) if (!fs.existsSync(path.join(dir, f))) fs.writeFileSync(path.join(dir, f), await fetchStored(f));
  log(`${kept.size} files from storage`);
}
await update(dir, { from, log });
if (!check) for (const f of fs.readdirSync(dir).filter(isMonth)) if (!kept.has(f) || f === "coins.json") await store(f, fs.readFileSync(path.join(dir, f)));

const mood = await moodHistory();
const practice = {};
let fills = null;
let replays = [];
let scouted = [];
/** Strategies the app wrote in earlier weeks: `{ id: rule }`. Retired ones are only remembered, so they are not written again. */
const own = {};
let known = new Set();
/** The rule each strategy follows now, for the improver to start from. */
const current = Object.fromEntries(STRATEGY_IDS.filter((id) => !STRATEGIES[id].practiceOnly && !isChoosy(id)).map((id) => [id, STRATEGIES[id].variants[0]]));
if (!check) {
  const { everyRow } = await import("../src/store.js");
  for (const v of await everyRow("strategy_versions", { status: "active" })) if (v.params && Object.hasOwn(current, v.strategy)) current[v.strategy] = v.params;
  const versions = (await everyRow("strategy_versions", { source: "invented" })).filter((v) => isInvented(v.strategy));
  known = new Set(versions.map((v) => v.strategy));
  for (const v of versions) if (v.status === "active") own[v.strategy] = current[v.strategy] = v.params;
  const { practiceOf } = await import("../src/services/lab.js");
  const { realFills } = await import("../src/services/lessons.js");
  fills = await realFills();
  log(`real purchases: ${JSON.stringify(fills)}`);
  const { replayOnchain, replayReadings } = await import("../src/ml/data/onchain.js");
  const learners = [...STRATEGY_IDS.filter((id) => !STRATEGIES[id].arbitrage), ...Object.keys(own)];
  for (const id of learners) practice[id] = await practiceOf(id, { max: 10_000 });
  log(`practice trades: ${learners.map((id) => `${id} ${practice[id].length}`).join(", ")}`);
  const file = "onchain-replays.json";
  const earlier = (await stored()).includes(file) ? JSON.parse(await fetchStored(file)) : null;
  const btc = await closedBars("BTC", 200);
  const change = (t) => {
    const i = btc.findLastIndex((b) => b.t + 4 * 3_600_000 <= t);
    return i >= 6 ? (btc[i].c / btc[i - 6].c - 1) * 100 : 0;
  };
  const next = await replayOnchain(earlier, { btc: change, moodAt: mood.at });
  await store(file, JSON.stringify(next));
  replays = next.replays;
  log(`${replays.length} on-chain replays, ${replays.length - (earlier?.replays.length ?? 0)} new`);
  // Every coin on every chain, whether or not a rule liked it.
  const SCOUT = "scout-replays.json";
  const before = (await stored()).includes(SCOUT) ? JSON.parse(await fetchStored(SCOUT)) : null;
  const all = await replayReadings(before, { btc: change, moodAt: mood.at });
  await store(SCOUT, JSON.stringify(all));
  scouted = all.replays;
  log(`${scouted.length} market readings followed to their end on all chains, ${scouted.length - (before?.replays.length ?? 0)} new, ${all.lost} lost sight of`);
}

const data = load(dir, { from });
log(`dataset ${data.id}: ${Object.keys(data.coins).length} coins, ${data.months[0]} to ${data.months.at(-1)}`);
const extraCost = Math.max(0, fills?.cex.extra ?? 0);
const ideas = await askForIdeas(config.llm).catch((err) => (log(`no ideas from the language model: ${err.message}`), []));
if (!check) {
  const { waitingIdeas } = await import("../src/services/aimodel/index.js");
  ideas.push(...(await waitingIdeas()).sort(() => Math.random() - 0.5)); // nobody's model always comes first
}
if (ideas.length) log(`${ideas.length} ideas from language models`);
// A new seed each week, so each run looks somewhere else.
const bed = testbed(data, { core: UNIVERSE, moodAt: mood.at, extraCost });
const written = inventWide(data, { bed, known, ideas: [...LIBRARY, ...ideas], seed: Math.floor(Date.now() / (7 * 86_400_000)), budgetMs: 15 * 60_000, log });
const improved = improveWide(bed, current, { budgetMs: 20 * 60_000, log });
// A built-in strategy that was improved earlier keeps its changes. The others may still pick any of their variants.
const changed = Object.fromEntries(Object.entries(current).filter(([, p]) => p.changes?.length));
const rules = { ...own, ...changed, ...Object.fromEntries(written.made.map((m) => [m.id, m.rule])), ...Object.fromEntries(Object.entries(improved.better).map(([id, b]) => [id, b.params])) };
const nameOf = (id) => (isInvented(id) ? describe(rules[id], id).name : STRATEGIES[id].name);
const built = buildWide([...STRATEGY_IDS.filter((id) => !STRATEGIES[id].practiceOnly), ...Object.keys(rules).filter(isInvented)], data, { moodAt: mood.at, core: UNIVERSE, practice, extraCost, rules, log });
built.onchain = build("onchain", {}, { practice: practice.onchain ?? [], replays });
built.scout = build("scout", {}, { practice: practice.scout ?? [], replays: scouted });
// Minutes of calculating leave dead connections behind. This lets them be noticed and dropped.
const settleDown = () => new Promise((r) => setTimeout(r, 1000));
await settleDown();

const pct = (x) => (x === null || x === undefined ? "-" : `${(x * 100).toFixed(2)}%`);
const line = (name, r) => `| ${name} | ${r.trades} | ${pct(r.win_rate)} | ${pct(r.average)} | ${r.day_average === undefined ? "" : pct(r.day_average)} | ${r.certainty === undefined ? "" : pct(r.certainty)} |`;
const table = [`Dataset ${data.id}: ${Object.keys(data.coins).length} coins, ${data.months[0]} to ${data.months.at(-1)}. Results on the last quarter, never trained on, after costs.`, "", "| Strategy | Trades | Won | Average trade | Average day | Sure it makes money |", "|---|---|---|---|---|---|"];
for (const [id, b] of Object.entries(built)) {
  if (!b?.backtest.every_coin) continue;
  table.push(line(`${nameOf(id)}, every coin`, b.backtest.every_coin), line(`${nameOf(id)}, every coin, no model`, b.backtest.every_coin_unfiltered), line(`${nameOf(id)}, coins the app would watch`, b.backtest.held_out));
}
table.push("", `The app wrote ${written.tried} new rules, checked the best ${written.checked} on prices they had not seen, and kept ${written.made.length}.`, ...written.made.map((m) => `- **${m.name}**: ${m.plain}`),
  "", `It tried ${improved.tried} single changes to the strategies in use. ${Object.keys(improved.better).length} go on trial.`, ...Object.entries(improved.better).map(([id, b]) => `- **${nameOf(id)}**: ${b.change} Last quarter: ${pct(b.record.last[0])} a day before, ${pct(b.record.last[1])} after.`));
console.log(`\n${table.join("\n")}\n`);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, table.join("\n"));

if (tradesDir) {
  fs.mkdirSync(tradesDir, { recursive: true });
  for (const [id, b] of Object.entries(built)) {
    if (!b?.trades) continue;
    const rows = b.trades.map((r) => [new Date(r.t).toISOString(), r.symbol, ...r.x, r.ret, r.ret > 0 ? 1 : 0].join(","));
    fs.writeFileSync(path.join(tradesDir, `${id}.csv`), [["time", "coin", ...FEATURES, "return", "won"].join(","), ...rows].join("\n"));
  }
}

if (!check) {
  const { buildReferee, lessonsFrom, strategyLessons } = await import("../src/ml/lab/referee.js");
  const { measureSources } = await import("../src/services/signals/catalogue.js");
  const { everyonesTrades } = await import("../src/services/lessons.js");
  const { saveBrain } = await import("../src/services/brain.js");
  const POSTS = "source-calls.json.gz";
  const names = await stored();
  const measured = await measureSources({ kept: names.includes(POSTS) ? JSON.parse(gunzipSync(await fetchStored(POSTS))) : null, log });
  await store(POSTS, gzipSync(JSON.stringify(measured.kept)));
  log(`tip sources: ${measured.sources.map((s) => `${s.ref} ${s.verdict}`).join(", ")}`);

  const people = await everyonesTrades();
  const memo = new Map();
  const seriesOf = (symbol) => {
    if (!memo.has(symbol)) memo.set(symbol, data.coins[symbol] ? series(stretches(data.coins[symbol], Infinity).at(-1)?.bars ?? []) : null);
    return memo.get(symbol)?.n ? memo.get(symbol) : null;
  };
  // Three years back: older markets are the strategies' business, this is about how people trade now.
  const recent = Date.now() - 3 * 365 * 86_400_000;
  const strategyRows = Object.entries(built).flatMap(([, b]) => (b?.trades ? strategyLessons(b.trades.filter((r) => r.t > recent), b.params) : []));
  const referee = buildReferee([...lessonsFrom([...people, ...measured.cases], seriesOf, { moodAt: mood.at }), ...strategyRows]);
  await settleDown();
  log(`referee: ${people.length} trades from users, ${referee ? JSON.stringify({ helps: referee.helps, ...referee.record }) : "too few trades yet"}`);

  // Average dollars traded per four hours over the last month.
  const coins = {};
  const end = data.coins.BTC.t.at(-1);
  for (const [symbol, d] of Object.entries(data.coins)) {
    let sum = 0;
    for (let i = d.t.length - 1; i >= 0 && d.t[i] > end - 30 * 86_400_000; i--) sum += d.c[i] * d.v[i];
    coins[symbol] = Math.round(sum / 180);
  }
  await saveBrain({ at: new Date().toISOString(), dataset: data.id, coins, fills, referee, users_trades: people.length, sources: measured.sources });

  const { adopt, learn } = await import("../src/services/lab.js");
  const { saveState } = await import("../src/store.js");
  const { ideasTested } = await import("../src/services/aimodel/index.js");
  const theirs = new Set(ideas.map(ruleId));
  await ideasTested(written.given.map(ruleId), written.scores.filter((s) => theirs.has(ruleId(s.rule))));
  const { runOnceLeased } = await import("../src/services/jobs.js");
  const versions = Object.fromEntries(Object.entries(built).map(([id, b]) => [id, b && { params: b.params, model: b.model, threshold: b.threshold, backtest: b.backtest, improved: Boolean(improved.better[id]) }]));
  // Practice trades are deleted after a year, so each run keeps the ones it learned from.
  const day = new Date().toISOString().slice(0, 10);
  await store(`runs/${day}.json.gz`, gzipSync(JSON.stringify({ dataset: data.id, months: data.months, commit: process.env.GITHUB_SHA ?? null, versions, practice, replays: replays.length })));
  let report = null;
  for (let i = 0; i < 30 && !report; i++) {
    if (i) await new Promise((r) => setTimeout(r, 20_000));
    report = await runOnceLeased("improve", async () => {
      const strategies = await learn({ built: versions });
      const fresh = Object.fromEntries(written.made.filter((m) => versions[m.id]).map((m) => [m.id, versions[m.id]]));
      const mine = await adopt(fresh);
      await saveState("inventor", { at: new Date().toISOString(), tried: written.tried, checked: written.checked, passed: written.passed, ...mine });
      await saveState("improver", { at: new Date().toISOString(), tried: improved.tried, better: Object.entries(improved.better).map(([id, b]) => ({ id, name: nameOf(id), change: b.change, started: strategies[id] === "new version on trial" })) });
      return { ...strategies, written: mine };
    });
  }
  if (!report) throw new Error("the app was busy for ten minutes, so nothing was put on trial");
  log(`strategies: ${JSON.stringify(report)}`);
}
