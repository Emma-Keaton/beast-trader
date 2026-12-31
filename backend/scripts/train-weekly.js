/**
 * The weekly training, run by GitHub (see .github/workflows/train.yml).
 *
 *   1. brings the price history of every coin up to date
 *   2. replays the on-chain readings the app collected
 *   3. rebuilds every strategy from that history and all practice trades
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
import { build } from "../src/ml/lab/build.js";
import { FEATURES, STRATEGIES, STRATEGY_IDS, series } from "../src/ml/lab/strategies.js";
import { buildWide, stretches } from "../src/ml/lab/wide.js";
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
if (!check) {
  const { practiceOf } = await import("../src/services/lab.js");
  const { realFills } = await import("../src/services/lessons.js");
  fills = await realFills();
  log(`real purchases: ${JSON.stringify(fills)}`);
  const { replayOnchain } = await import("../src/ml/data/onchain.js");
  for (const id of STRATEGY_IDS) practice[id] = await practiceOf(id, { max: 10_000 });
  log(`practice trades: ${STRATEGY_IDS.map((id) => `${id} ${practice[id].length}`).join(", ")}`);
  const file = "onchain-replays.json";
  const known = (await stored()).includes(file) ? JSON.parse(await fetchStored(file)) : null;
  const btc = await closedBars("BTC", 200);
  const change = (t) => {
    const i = btc.findLastIndex((b) => b.t + 4 * 3_600_000 <= t);
    return i >= 6 ? (btc[i].c / btc[i - 6].c - 1) * 100 : 0;
  };
  const next = await replayOnchain(known, { btc: change, moodAt: mood.at });
  await store(file, JSON.stringify(next));
  replays = next.replays;
  log(`${replays.length} on-chain replays, ${replays.length - (known?.replays.length ?? 0)} new`);
}

const data = load(dir, { from });
log(`dataset ${data.id}: ${Object.keys(data.coins).length} coins, ${data.months[0]} to ${data.months.at(-1)}`);
const built = buildWide(STRATEGY_IDS.filter((id) => !STRATEGIES[id].practiceOnly), data, { moodAt: mood.at, core: UNIVERSE, practice, extraCost: Math.max(0, fills?.cex.extra ?? 0), log });
built.onchain = build("onchain", {}, { practice: practice.onchain ?? [], replays });
// Minutes of calculating leave dead connections behind. This lets them be noticed and dropped.
const settleDown = () => new Promise((r) => setTimeout(r, 1000));
await settleDown();

const pct = (x) => (x === null || x === undefined ? "-" : `${(x * 100).toFixed(2)}%`);
const line = (name, r) => `| ${name} | ${r.trades} | ${pct(r.win_rate)} | ${pct(r.average)} | ${r.day_average === undefined ? "" : pct(r.day_average)} | ${r.certainty === undefined ? "" : pct(r.certainty)} |`;
const table = [`Dataset ${data.id}: ${Object.keys(data.coins).length} coins, ${data.months[0]} to ${data.months.at(-1)}. Results on the last quarter, never trained on, after costs.`, "", "| Strategy | Trades | Won | Average trade | Average day | Sure it makes money |", "|---|---|---|---|---|---|"];
for (const [id, b] of Object.entries(built)) {
  if (!b?.backtest.every_coin) continue;
  table.push(line(`${STRATEGIES[id].name}, every coin`, b.backtest.every_coin), line(`${STRATEGIES[id].name}, every coin, no model`, b.backtest.every_coin_unfiltered), line(`${STRATEGIES[id].name}, the ${UNIVERSE.length} coins the app trades`, b.backtest.held_out));
}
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

  const { learn } = await import("../src/services/lab.js");
  const { runOnceLeased } = await import("../src/services/jobs.js");
  const versions = Object.fromEntries(Object.entries(built).map(([id, b]) => [id, b && { params: b.params, model: b.model, threshold: b.threshold, backtest: b.backtest }]));
  // Practice trades are deleted after a year, so each run keeps the ones it learned from.
  const day = new Date().toISOString().slice(0, 10);
  await store(`runs/${day}.json.gz`, gzipSync(JSON.stringify({ dataset: data.id, months: data.months, commit: process.env.GITHUB_SHA ?? null, versions, practice, replays: replays.length })));
  let report = null;
  for (let i = 0; i < 30 && !report; i++) {
    if (i) await new Promise((r) => setTimeout(r, 20_000));
    report = await runOnceLeased("improve", () => learn({ built: versions }));
  }
  if (!report) throw new Error("the app was busy for ten minutes, so nothing was put on trial");
  log(`strategies: ${JSON.stringify(report)}`);
}
