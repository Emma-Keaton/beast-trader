/**
 * Four-hour prices for every coin Gate.io has listed against USDT, coins that
 * later failed included, and what futures traders were paying at the time.
 *
 * Source: Gate.io's free public archive, one small file per coin per month.
 * It is kept here as one file per month holding every coin. A finished month
 * never changes, so a weekly run downloads only what is new.
 */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";

const FILES = "https://download.gatedata.org";
const API = "https://api.gateio.ws/api/v4";
export const FIRST_MONTH = "2020-01";

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** The body, or null when the file does not exist. Anything else is retried, then thrown. */
async function download(url, { tries = 5, timeoutMs = 30_000 } = {}) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (err) {
      if (i >= tries) throw new Error(`${url}: ${err.message}`, { cause: err });
      await pause(500 * 2 ** i);
    }
  }
}
const getJson = async (url, opts) => JSON.parse((await download(url, opts)) ?? "null");

/** Run `fn` over `items`, `width` at a time. */
export async function pooled(items, width, fn) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, async () => {
    while (next < items.length) await fn(items[next++]);
  }));
}

export function monthsBetween(from, to) {
  const out = [];
  for (let [y, m] = from.split("-").map(Number); ; m === 12 ? (y++, (m = 1)) : m++) {
    const s = `${y}-${String(m).padStart(2, "0")}`;
    if (s > to) return out;
    out.push(s);
  }
}
export const monthOf = (ms) => new Date(ms).toISOString().slice(0, 7);
export const lastFullMonth = (now = Date.now()) => monthOf(new Date(now).setUTCDate(0));

/* ── which coins ──────────────────────────────────────────────────────────── */

const DOLLARS = new Set("USDC,DAI,TUSD,USDP,PAX,BUSD,FDUSD,USDD,GUSD,USDE,PYUSD,USD1,USDG,RLUSD,EUR,EURC,EURS,EURT,GBP,FRAX,LUSD,SUSD,CUSD,USDJ,USTC,HUSD,XAUT,PAXG,WBTC,STETH,WETH,WSTETH,WEETH,CBBTC,CBETH,RETH,WBETH,JITOSOL,MSOL,BNSOL,BBSOL".split(","));
/** Tokens that are something else in disguise: dollars, gold, wrapped coins, and 3x or 5x bets that reset daily. */
export const isCoin = (s) => /^[A-Z0-9]{1,20}$/.test(s) && !DOLLARS.has(s) && !/\d[LS]$/.test(s) && !/(BULL|BEAR)$/.test(s);

/** Coins that made headlines by failing. Their files remain although trading stopped. */
const FAILED = "LUNA,UST,FTT,SRM,CEL,ANC,MIR,VGX,TITAN,IRON,HNT,TIME,OHM,SPELL,WAVES,BSV,XEM,OMG,NU,KEEP,REP,BTT,MATIC,EOS,FTM,MKR,RNDR,AGIX,OCEAN,KLAY,TORN,REN,BTG,BNT,MULTI,HOOK,NULS,LOOM,XMR,DREP,AUTO,FOR,DOCK,EPX,TVK,PLA,POLS,RAMP,BOND".split(",");

/**
 * `[{ symbol, from }]`. `from` is the first month to look at, or null when it
 * has to be found. Names come from several places because Gate.io's own list
 * leaves out what it stopped trading, and learning only from survivors would
 * make every strategy look better than it is.
 */
export async function coins() {
  const live = (await getJson(`${API}/spot/currency_pairs`)).filter((p) => p.quote === "USDT" && isCoin(p.base));
  const out = new Map(live.map((p) => {
    const start = Number(p.buy_start) * 1000;
    return [p.base, { symbol: p.base, from: start > Date.parse(FIRST_MONTH) ? monthOf(start) : FIRST_MONTH }];
  }));
  const [binance, hyperliquid] = await Promise.all([binanceNames(), hyperliquidNames()].map((p) => p.catch((err) => (console.warn("[archive] a list of old coins is missing:", err.message), []))));
  for (const s of [...FAILED, ...binance, ...hyperliquid]) if (isCoin(s) && !out.has(s)) out.set(s, { symbol: s, from: null });
  return [...out.values()];
}

/** Every pair Binance ever archived. Not reachable from every country. */
async function binanceNames() {
  const out = [];
  for (let marker = ""; ; ) {
    const xml = String(await download(`https://s3-ap-northeast-1.amazonaws.com/data.binance.vision?delimiter=/&prefix=data/spot/monthly/klines/&marker=${marker}`, { tries: 2, timeoutMs: 10_000 }));
    out.push(...[...xml.matchAll(/klines\/([A-Z0-9]+)USDT\//g)].map((m) => m[1]));
    marker = /<NextMarker>([^<]+)/.exec(xml)?.[1];
    if (!marker) return [...new Set(out)];
  }
}
async function hyperliquidNames() {
  const res = await fetch("https://api.hyperliquid.xyz/info", { method: "POST", headers: { "content-type": "application/json" }, body: '{"type":"meta"}', signal: AbortSignal.timeout(15_000) });
  return (await res.json()).universe.map((u) => u.name.toUpperCase());
}

/* ── files ────────────────────────────────────────────────────────────────── */

const fileUrl = (kind, symbol, month) => `${FILES}/${kind}/${month.replace("-", "")}/${symbol}_USDT-${month.replace("-", "")}.csv.gz`;
const rowsOf = (buf) => gunzipSync(buf).toString().split("\n").filter(Boolean).map((l) => l.split(",").map(Number));

/** Archive columns are time, volume, close, high, low, open. Impossible rows are dropped. */
export function readBars(rows) {
  const seen = new Map();
  for (const [t, v, c, h, l, o] of rows) {
    if (t % 14_400 === 0 && l > 0 && h >= Math.max(o, c) && l <= Math.min(o, c) && v >= 0) seen.set(t, [t, o, h, l, c, v]);
  }
  return [...seen.values()].sort((a, b) => a[0] - b[0]);
}

async function monthOfCoin(symbol, month) {
  const file = await download(fileUrl("spot/candlesticks_4h", symbol, month));
  if (!file) return null;
  const bars = readBars(rowsOf(file));
  if (!bars.length) return null;
  const fees = await download(fileUrl("futures_usdt/funding_applies", symbol, month));
  return { bars, ...(fees ? { funding: rowsOf(fees).filter((r) => Number.isFinite(r[1])) } : {}) };
}

/** Months in which an old coin traded, found by looking twice a year and then filling in. */
async function monthsTraded(symbol, months) {
  const hits = [];
  for (let i = 0; i < months.length; i += 6) if (await download(fileUrl("spot/candlesticks_4h", symbol, months[i]))) hits.push(i);
  return hits.length ? months.slice(Math.max(0, hits[0] - 5), hits.at(-1) + 6) : [];
}

/** Hourly prices of one coin for the given months, `{ t, o, h, l, c, v }` in ms, the unfinished month included. */
export async function hourly(symbol, months) {
  const rows = [];
  for (const m of months) {
    const file = await download(fileUrl("spot/candlesticks_1h", symbol, m));
    if (file) rows.push(...rowsOf(file).map(([t, v, c, h, l, o]) => [t, o, h, l, c, v]));
    else if (m >= lastFullMonth()) {
      const start = Date.parse(`${m}-01`) / 1000;
      const got = await getJson(`${API}/spot/candlesticks?currency_pair=${symbol}_USDT&interval=1h&from=${start}&to=${Math.min(Math.floor(Date.now() / 1000), start + 31 * 86_400)}`, { tries: 2 }).catch(() => null);
      rows.push(...(got ?? []).map((k) => [+k[0], +k[5], +k[3], +k[4], +k[2], +k[1]]));
    }
  }
  return rows.filter((r) => r[3] > 0).sort((a, b) => a[0] - b[0]).map(([t, o, h, l, c, v]) => ({ t: t * 1000, o, h, l, c, v }));
}

const LIST = "coins.json";
const nameOf = (month) => `prices-${month}.json.gz`;
export const sha = (buf) => createHash("sha256").update(buf).digest("hex");

/**
 * Bring `dir` up to date and return the list of months.
 * A month is written only when every coin in it was answered for, so an
 * interrupted run continues where it stopped instead of leaving holes.
 */
export async function update(dir, { from = FIRST_MONTH, to = lastFullMonth(), width = 40, only, log = console.log } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const months = monthsBetween(from, to);
  const missing = months.filter((m) => !fs.existsSync(path.join(dir, nameOf(m))));
  if (missing.length) {
    const listFile = path.join(dir, LIST);
    const known = fs.existsSync(listFile) ? JSON.parse(fs.readFileSync(listFile, "utf8")) : {};
    const list = (await coins()).filter((c) => !only || only.includes(c.symbol));
    await pooled(list, width, async ({ symbol, from: start }) => {
      if (start) known[symbol] = { from: start };
      else if (!known[symbol] || missing.length > 1) {
        const m = await monthsTraded(symbol, months);
        known[symbol] = m.length ? { from: m[0], to: m.at(-1) } : { from: "9999-12" };
      }
    });
    fs.writeFileSync(listFile, JSON.stringify(known));
    log(`${Object.values(known).filter((k) => k.from !== "9999-12").length} coins, ${missing.length} months to download`);
    // Newest first: recent months matter most if the run is cut short.
    for (const month of missing.reverse()) {
      const out = {};
      const wanted = Object.entries(known).filter(([, k]) => k.from <= month && !(k.to < month)).map(([s]) => s);
      await pooled(wanted, width, async (symbol) => {
        const got = await monthOfCoin(symbol, month);
        if (got) out[symbol] = got;
      });
      if (!Object.keys(out).length) throw new Error(`no prices at all for ${month}`);
      const target = path.join(dir, nameOf(month));
      fs.writeFileSync(`${target}.part`, gzipSync(JSON.stringify(out)));
      fs.renameSync(`${target}.part`, target);
      log(`${month}: ${Object.keys(out).length} coins`);
    }
  }
  return months;
}

/**
 * Everything in `dir`, coin by coin:
 * `{ SYMBOL: { t, o, h, l, c, v, funding: [[seconds, rate]] } }`, times in ms.
 * `id` names exactly this set of files, so a result can be traced to its data.
 */
export function load(dir, { from = FIRST_MONTH, to = "9999-12" } = {}) {
  const files = fs.readdirSync(dir).filter((f) => /^prices-\d{4}-\d\d\.json\.gz$/.test(f)).sort().filter((f) => f >= nameOf(from) && f <= nameOf(to));
  const parts = new Map();
  const hash = createHash("sha256");
  for (const f of files) {
    const buf = fs.readFileSync(path.join(dir, f));
    hash.update(f).update(sha(buf));
    for (const [symbol, d] of Object.entries(JSON.parse(gunzipSync(buf)))) {
      const p = parts.get(symbol) ?? { cols: [], funding: [] };
      p.cols.push(Array.from({ length: 6 }, (_, k) => Float64Array.from(d.bars, (b) => b[k])));
      if (d.funding) p.funding.push(...d.funding);
      parts.set(symbol, p);
    }
  }
  const out = {};
  for (const [symbol, p] of parts) {
    const n = p.cols.reduce((s, c) => s + c[0].length, 0);
    const cols = Array.from({ length: 6 }, () => new Float64Array(n));
    let at = 0;
    for (const c of p.cols) {
      c.forEach((a, k) => cols[k].set(a, at));
      at += c[0].length;
    }
    const [t, o, h, l, c, v] = cols;
    out[symbol] = { t: t.map((s) => s * 1000), o, h, l, c, v, funding: p.funding };
  }
  return { id: hash.digest("hex").slice(0, 12), months: files.map((f) => f.slice(7, 14)), coins: out };
}
