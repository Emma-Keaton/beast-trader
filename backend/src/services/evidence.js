/**
 * What the big money is doing about one coin, as something a decision can use.
 *
 * Whale transfers, large exchange orders, volume bursts and futures positioning
 * are all added up into one number per coin. It is given to every strategy's
 * model, it can block a purchase, and it is shown to the user in plain words.
 * Purchases it blocks are still followed on paper, so the app can check whether
 * blocking them was right.
 */
import { refereeAgainst, thinCoin } from "./brain.js";
import { TtlCache } from "../core/cache.js";
import { findRows } from "../store.js";
import { listedCoins, moodHistory } from "./bars.js";
import { sourceRecord } from "./sourceRecord.js";
import { breadth, otherExchanges } from "./venues.js";

const WINDOW_MS = 6 * 3600_000;
const HALF_LIFE_MS = 90 * 60_000;
const STABLE = new Set(["USDT", "USDC"]);
/** Movement needed before it says much. Small coins need less. */
const FLOOR = { cex: 2_000_000, dex: 100_000, market: 50_000_000 };
/** Hourly futures fee above which buyers are crowded (about 0.7% a day). */
const CROWDED = 0.0003;
const AGAINST = -0.4;

const cache = new TtlCache({ max: 5, staleMs: 30_000, name: "evidence" });

/** The API returns at most 1000 rows at a time, and a busy market makes more than that. */
async function recentMoves() {
  const since = ["ts", new Date(Date.now() - WINDOW_MS).toISOString()];
  const out = [];
  for (let offset = 0; offset < 5000; offset += 1000) {
    const page = await findRows("money_movements", {}, { order: "ts.desc", limit: 1000, offset, since });
    // Price moves are already in the prices. Counting them as money would count them twice.
    out.push(...page.filter((m) => !m.kind.endsWith("_move")));
    if (page.length < 1000) break;
  }
  return out;
}

/** Everything needed to judge any coin, fetched once and shared. */
export const gather = () =>
  cache.fetch("all", async () => {
    const [moves, listed, mood, others, wide, record] = await Promise.all([
      recentMoves().catch(() => []),
      listedCoins().catch(() => ({})),
      moodHistory(1),
      otherExchanges().catch(() => null),
      breadth().catch(() => null),
      sourceRecord().catch(() => null),
    ]);
    return { moves, listed, mood, others, breadth: wide, record };
  }, 45_000);

/** Signed dollars: above zero is buying. Coins sent to an exchange are usually about to be sold. */
export function signedUsd(m) {
  const usd = Number(m.amount_usd) || 0;
  const share = Number(m.detail?.buy_share);
  if (m.kind === "cex_spike" && Number.isFinite(share)) return usd * (2 * share - 1);
  if (m.kind === "open_bets") return (m.side === "buy" ? usd : -usd) * 0.25;
  if (m.side === "buy" || m.side === "outflow") return usd;
  if (m.side === "sell" || m.side === "inflow") return -usd;
  return 0;
}

const EXCHANGE = { binance: "Binance", okx: "OKX", coinbase: "Coinbase", gate: "Gate.io" };
/** Which track record a movement belongs to. */
const sourceOf = (m) => (m.kind === "open_bets" ? "futures" : m.kind === "whale_transfer" ? "wallets" : m.kind === "dex_spike" ? "pools" : m.source);
const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  const h = Math.floor(s.length / 2);
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
};

function weigh(rows, floor, now, weights = {}) {
  let [net, gross, bought, sold] = [0, 0, 0, 0];
  for (const m of rows) {
    const usd = signedUsd(m);
    const w = 0.5 ** (Math.max(0, now - Date.parse(m.ts)) / HALF_LIFE_MS) * (weights[sourceOf(m)] ?? 1);
    net += usd * w;
    gross += Math.abs(usd) * w;
    if (usd > 0) bought += usd;
    else sold -= usd;
  }
  return { score: gross ? net / (gross + floor) : 0, net, gross, bought, sold };
}

const money = (n) => (n >= 1e9 ? `$${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : `$${Math.round(n / 1e3)}K`);
const sameAddress = (a, b) => (b.startsWith("0x") ? String(a).toLowerCase() === b.toLowerCase() : a === b);

/**
 * @param data from `gather()`
 * @returns `{ flow, market, funding, mood, against, lines }`. `flow` runs from -1
 *   (all selling) to 1 (all buying). `against` is why not to buy, or null.
 */
export function readEvidence(data, { symbol, address = null }, now = Date.now()) {
  // A ticker can be copied, so an on-chain coin is matched by its address.
  const mine = data.moves.filter((m) => (address ? sameAddress(m.to_address, address) && m.kind === "dex_spike" : m.symbol === symbol && m.kind !== "dex_spike"));
  const floor = address ? FLOOR.dex : FLOOR.cex;
  const weights = data.record?.weights ?? {};
  const ignore = data.record?.ignore ?? {};
  const { net, gross, bought, sold } = weigh(mine, floor, now, weights);
  // What each source says by itself, kept with every practice trade so its record can be checked.
  const by = {};
  for (const s of new Set(mine.map(sourceOf))) by[s] = round(weigh(mine.filter((m) => sourceOf(m) === s), floor / 4, now).score);
  if (data.breadth) by.breadth = round((2 * data.breadth.up) / data.breadth.of - 1);
  const flow = gross || weights.breadth ? Math.max(-1, Math.min(1, (net + (weights.breadth ?? 0) * (by.breadth ?? 0) * floor) / (gross + floor))) : 0;
  // Dollars arriving at exchanges are waiting to buy, the reverse of coins arriving.
  const market = -weigh(data.moves.filter((m) => STABLE.has(m.symbol)), FLOOR.market, now).score;
  // The middle value across exchanges, so one unusual exchange cannot mislead.
  const fees = address ? [] : [data.listed[symbol]?.funding, ...(data.others?.funding ?? []).map((f) => f[symbol])].filter(Number.isFinite);
  const funding = fees.length ? median(fees) : 0;

  const lines = [];
  if (bought + sold > 0) lines.push(`Big traders bought ${bought ? money(bought) : "none"} and sold ${sold ? money(sold) : "none"} of ${symbol} in the last 6 hours${where(mine)}.`);
  if (Math.abs(market) > 0.2) lines.push(market > 0 ? "Large amounts of dollars are arriving at exchanges, ready to buy." : "Large amounts of dollars are leaving exchanges.");
  if (funding > CROWDED) lines.push("Many people are already betting on a rise, so a drop could be sharp.");
  if (data.breadth) lines.push(`${data.breadth.up} of the ${data.breadth.of} largest coins are up today.`);
  if (data.mood.value !== null) lines.push(`The overall market mood is ${String(data.mood.label).toLowerCase()} (${data.mood.value} out of 100).`);

  let against = null;
  let kind = null;
  if (flow <= AGAINST && !ignore.selling) [against, kind] = [`big traders are mostly selling ${symbol}`, "selling"];
  else if (funding > CROWDED && !ignore.crowded) [against, kind] = [`too many people are already betting on ${symbol} rising`, "crowded"];
  return { by, against_kind: kind, flow: round(flow), market: round(market), funding, mood: data.mood.latest, against, lines };
}
/** Names the exchanges the trades were seen on. */
function where(moves) {
  const names = [...new Set(moves.map((m) => EXCHANGE[m.source]).filter(Boolean))];
  return names.length ? ` on ${names.join(", ").replace(/, ([^,]*)$/, " and $1")}` : "";
}

/** True when our price for a coin is far from what the other exchanges show, so it cannot be trusted. */
export function priceIsOff(data, symbol, price) {
  const others = (data.others?.prices ?? []).map((p) => p[symbol]).filter((p) => p > 0);
  return others.length > 0 && Math.abs(price / median(others) - 1) > 0.015;
}

const round = (n) => Number(n.toFixed(3)) || 0;

/** Position size multiplier: smaller when the big money leans the other way. */
export const sizeFor = (e) => Math.max(0.5, Math.min(1, 0.85 + 0.35 * e.flow));

/** A second opinion on someone else's tip. Never throws: no opinion is a fine answer. */
export async function secondOpinion({ symbol, side, address = null, entry = null, stop = null, target = null }) {
  try {
    // Someone else's tip is always warned about, whatever the strategies have learned.
    const data = await gather();
    const e = readEvidence({ ...data, record: { ...data.record, ignore: {} } }, { symbol, address });
    const agree = side === "buy" ? e.flow : -e.flow;
    const flowAgainst = side === "buy" ? e.against : e.flow >= -AGAINST ? `big traders are mostly buying ${symbol}` : null;
    // The exchange lists know listed coins only. An on-chain coin is checked when it is bought.
    const other = address || flowAgainst ? null : (await thinCoin(symbol)) ?? (await refereeAgainst({ symbol, side, entry, stop, target, mood: e.mood, flow: e.flow, funding: e.funding * 1e4 }).catch(() => null));
    return { score: round(agree), against: flowAgainst ?? other, lines: e.lines };
  } catch (err) {
    console.warn("[evidence]", err.message);
    return { score: 0, against: null, lines: [] };
  }
}
