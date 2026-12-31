/**
 * Bring your own model.
 *
 *   npm run model:export -- dip rows.csv
 *       every historical trade the strategy would have made, with what the model
 *       sees and whether it won. Train on this with any tool.
 *   npm run model:import -- dip model.onnx [threshold]
 *       puts an ONNX model on trial: it trades on paper beside the version in
 *       use, and replaces it only by doing better.
 *
 * The model takes one float32 table (rows × features, in the CSV's order) and
 * returns the chance of a win, as one column or as [lose, win].
 */
import fs from "node:fs";
import { fetchedMarket, historicalTrades } from "../src/ml/lab/data.js";
import { STRATEGIES, FEATURES } from "../src/ml/lab/strategies.js";
import { runOnnx } from "../src/ml/onnx.js";
import { findRows, insertRow } from "../src/store.js";

const [action, strategy, file, threshold = "0"] = process.argv.slice(2);
const stop = (msg) => (console.error(msg), process.exit(1));
if (!STRATEGIES[strategy] || !file) stop(`usage: model:${action} -- <${Object.keys(STRATEGIES).join("|")}> <file>`);
const names = STRATEGIES[strategy].features ?? FEATURES;
const [active] = await findRows("strategy_versions", { strategy, status: "active" }, { limit: 1 });

if (action === "export") {
  if (STRATEGIES[strategy].practiceOnly) stop("this strategy has no price history to export");
  const rows = historicalTrades(strategy, active?.params ?? STRATEGIES[strategy].variants[0], await fetchedMarket());
  fs.writeFileSync(file, [["time", ...names, "return", "won"].join(","), ...rows.map((r) => [new Date(r.t).toISOString(), ...r.x, r.ret, r.ret > 0 ? 1 : 0].join(","))].join("\n"));
  console.log(`${rows.length} trades written to ${file}`);
} else {
  if (!active) stop("this strategy has no version in use yet; run the improve job first");
  if ((await findRows("strategy_versions", { strategy, status: "testing" }, { limit: 1 })).length) stop("this strategy already has a version on trial");
  const min = Number(threshold);
  if (!(min >= 0 && min < 1)) stop("the threshold must be from 0 up to 1");
  const onnx = fs.readFileSync(file).toString("base64");
  const [p] = await runOnnx("import", onnx, [names.map(() => 0)]).catch((err) => stop(`this model cannot be used: ${err.message}`));
  await insertRow("strategy_versions", { strategy, status: "testing", source: "imported", params: active.params, model: null, onnx, threshold: min, backtest: { returns: [], trained_on: null }, activated_at: null });
  console.log(`on trial. It answers ${p.toFixed(3)} to an all-zero row.`);
}
