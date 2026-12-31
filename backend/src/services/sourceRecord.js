/**
 * Learns which market sources to listen to.
 *
 * Every practice trade remembers what each source said when it was opened. Once
 * the result is known, sources that were right count for more and sources that
 * were wrong count for less. The same record decides whether refusing trades
 * because of a warning has been worth it.
 */
import { certainty } from "../ml/lab/record.js";
import { findRows, loadState, saveState } from "../store.js";

export const MIN_CASES = 30;
const KEY = "source_record";
/** Watched, but given no say until its record earns one. */
export const WATCH_ONLY = new Set(["breadth"]);

const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;

function correlation(pairs) {
  const [mx, my] = [mean(pairs.map((p) => p[0])), mean(pairs.map((p) => p[1]))];
  let [xy, xx, yy] = [0, 0, 0];
  for (const [x, y] of pairs) {
    xy += (x - mx) * (y - my);
    xx += (x - mx) ** 2;
    yy += (y - my) ** 2;
  }
  return xx > 0 && yy > 0 ? xy / Math.sqrt(xx * yy) : 0;
}

/** Several strategies can buy one coin at one moment. That is one case, not several. */
function cases(trades) {
  const by = new Map();
  for (const t of trades) {
    const ret = Number(t.return_pct);
    if (!Number.isFinite(ret) || !t.evidence) continue;
    const key = `${t.chain}:${t.token_mint ?? t.symbol}:${t.bar_at}`;
    // One coin that multiplied tenfold must not decide everything.
    const c = by.get(key) ?? { evidence: t.evidence, refused: t.skipped_reason ? t.evidence.against_kind : null, rets: [] };
    c.rets.push(Math.max(-0.5, Math.min(0.5, ret)));
    by.set(key, c);
  }
  return [...by.values()].map((c) => ({ ...c, ret: mean(c.rets) }));
}

/** @returns `{ weights: { source: number }, cases: { source: n }, ignore: { kind: true } }` */
export function learnSources(trades) {
  const all = cases(trades);
  const out = { weights: {}, cases: {}, ignore: {} };
  const names = new Set(all.flatMap((c) => Object.keys(c.evidence.by ?? {})));
  for (const s of names) {
    const pairs = all.filter((c) => c.evidence.by?.[s]).map((c) => [c.evidence.by[s], c.ret]);
    out.cases[s] = pairs.length;
    if (pairs.length < MIN_CASES) continue;
    // Few cases move the weight only a little.
    const edge = 3 * correlation(pairs) * (pairs.length / (pairs.length + 50));
    out.weights[s] = Number((WATCH_ONLY.has(s) ? Math.max(0, Math.min(1, edge)) : Math.max(0.25, Math.min(1.75, 1 + edge))).toFixed(3));
  }
  for (const kind of ["selling", "crowded"]) {
    const refused = all.filter((c) => c.refused === kind).map((c) => c.ret);
    // Stop refusing only when the refused trades clearly would have made money.
    if (refused.length >= MIN_CASES && mean(refused) > 0 && certainty(refused) >= 0.9) out.ignore[kind] = true;
  }
  return out;
}

export async function updateSourceRecord(now = Date.now()) {
  const trades = await findRows("lab_trades", { status: "settled" }, { order: "opened_at.desc", limit: 1000 });
  const record = learnSources(trades);
  await saveState(KEY, { ...record, at: new Date(now).toISOString() });
  return record;
}

export const sourceRecord = async () => (await loadState(KEY)) ?? { weights: {}, cases: {}, ignore: {} };
