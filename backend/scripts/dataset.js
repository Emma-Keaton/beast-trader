/** Downloads the price history the strategies learn from: `npm run dataset`. Safe to stop and start again. */
import path from "node:path";
import { config } from "../src/config.js";
import { update } from "../src/ml/data/archive.js";

const started = Date.now();
const months = await update(path.join(config.dataDir, "training"), { log: (m) => console.log(`${Math.round((Date.now() - started) / 1000)}s ${m}`) });
console.log(`${months.length} months ready`);
