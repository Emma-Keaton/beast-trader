/**
 * Arbitrage: two trades at once that cancel each other's risk, for the small
 * difference between them. Two kinds, each with its own record:
 *
 *   arb_gap    buy a coin on one exchange and sell it on another at a higher price
 *   arb_carry  buy a coin and bet the same amount on its fall with futures. Price
 *              moves cancel out, and what remains is the fee futures buyers pay
 *
 * Practice money only. Nothing here can send an order; `livearb.js` does that,
 * for price gaps only, and only once the owner opens it. Results are worked out
 * from the real order books and after every fee, or they would mean nothing.
 *
 * A trade is followed as one number, its value per dollar tied up, starting at
 * 1. So the ledgers for practice trades work on it unchanged: `venue` is "arb",
 * `token_mint` is the trade's key, and its "price" is that number.
 */
import { getJSON } from "../core/http.js";
import { findRows, insertNew, insertRow, loadState, saveState, updateWhere } from "../store.js";
import { isStable } from "./movers.js";

const STATE = "arbitrage";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const quick = { timeoutMs: 8000, retries: 0 };

export const GAP = {
  /** Dollars on each side. The order books must really hold this much. */
  size: 1000,
  /** Two exchange fees of 0.1%, and the cost of later moving money back into place. */
  cost: 0.003,
  /** Worth doing only above this, after all costs. */
  minNet: 0.001,
  /** More than this is another coin with the same ticker, or one that can't be moved. */
  max: 0.03,
  minVolume: 300_000,
  /** A gap nobody closes for half an hour can't be closed: deposits or withdrawals are stopped. */
  stuckMs: 30 * MINUTE,
  /** After a longer pause between looks, nobody knows how old a gap is, so it counts as stuck. */
  awayMs: 10 * MINUTE,
  /** It must survive until the next look, because this app is not the fastest. */
  seenMs: 40_000,
  againMs: HOUR,
};

export const CARRY = {
  /** In and out: 0.1% twice on the coin and 0.05% twice on the futures. */
  cost: 0.003,
  enter: 0.15,
  leave: 0.05,
  minVolume: 3_000_000,
  maxOpen: 5,
  minMs: DAY,
  maxMs: 30 * DAY,
  /** Past this rise, a real futures bet would need more money added to stay open. */
  maxRise: 0.5,
  checkMs: 30 * MINUTE,
};

const tradable = (s) => /^[A-Z0-9]{2,15}$/.test(s) && !isStable(s) && !/\d[LS]$/.test(s);

/* ── what each exchange shows, without a key ──────────────────────────────── */

const okx = async (path) => {
  const j = await getJSON(`https://www.okx.com/api/v5${path}`, quick);
  if (j?.code !== "0") throw new Error(`okx: ${j?.msg || j?.code || "unexpected answer"}`);
  return j.data;
};
const levels = (rows) => rows.map((r) => [Number(r[0]), Number(r[1])]);
const table = (rows) => new Map(rows.filter((r) => tradable(r.symbol) && r.bid > 0 && r.ask >= r.bid).map((r) => [r.symbol, r]));
const BN = "https://data-api.binance.vision/api/v3";

/** Only exchanges users can connect, so a good result is one they could repeat. */
const VENUES = {
  binance: {
    name: "Binance",
    async tickers() {
      const [book, day] = await Promise.all([getJSON(`${BN}/ticker/bookTicker`, quick), getJSON(`${BN}/ticker/24hr?type=MINI`, quick)]);
      const volume = new Map(day.map((d) => [d.symbol, Number(d.quoteVolume)]));
      return book.filter((b) => b.symbol.endsWith("USDT")).map((b) => ({ symbol: b.symbol.slice(0, -4), bid: +b.bidPrice, ask: +b.askPrice, volume: volume.get(b.symbol) ?? 0 }));
    },
    async book(s) {
      const b = await getJSON(`${BN}/depth?symbol=${s}USDT&limit=50`, quick);
      return { bids: levels(b.bids), asks: levels(b.asks) };
    },
  },
  okx: {
    name: "OKX",
    tickers: async () => okxTickers(await okx("/market/tickers?instType=SPOT"), "-USDT"),
    async book(s) {
      const [b] = await okx(`/market/books?instId=${s}-USDT&sz=50`);
      return { bids: levels(b.bids), asks: levels(b.asks) };
    },
  },
  kucoin: {
    name: "KuCoin",
    tickers: async () => (await getJSON("https://api.kucoin.com/api/v1/market/allTickers", quick)).data.ticker.filter((t) => t.symbol.endsWith("-USDT")).map((t) => ({ symbol: t.symbol.slice(0, -5), bid: +t.buy, ask: +t.sell, volume: +t.volValue })),
    async book(s) {
      const b = (await getJSON(`https://api.kucoin.com/api/v1/market/orderbook/level2_20?symbol=${s}-USDT`, quick)).data;
      return { bids: levels(b.bids), asks: levels(b.asks) };
    },
  },
  bybit: {
    name: "Bybit",
    tickers: async () => (await getJSON("https://api.bybit.com/v5/market/tickers?category=spot", quick)).result.list.filter((t) => t.symbol.endsWith("USDT")).map((t) => ({ symbol: t.symbol.slice(0, -4), bid: +t.bid1Price, ask: +t.ask1Price, volume: +t.turnover24h })),
    async book(s) {
      const b = (await getJSON(`https://api.bybit.com/v5/market/orderbook?category=spot&symbol=${s}USDT&limit=50`, quick)).result;
      return { bids: levels(b.b), asks: levels(b.a) };
    },
  },
};
export const okxTickers = (rows, ending) => rows.filter((t) => t.instId.endsWith(ending)).map((t) => ({ symbol: t.instId.slice(0, -ending.length), bid: +t.bidPx, ask: +t.askPx, volume: +t.volCcy24h * (ending === "-USDT" ? 1 : +t.last) }));
export const orderBook = (venue, symbol) => VENUES[venue].book(symbol);
/** Exchanges where gaps are looked for. Others can be connected, but don't count here. */
export const ARB_EXCHANGES = Object.keys(VENUES);
export const venueTickers = async (id) => {
  if (!VENUES[id]) throw new Error(`${id} has no open price list here`);
  return VENUES[id].tickers();
};
export const venueName = (id) => VENUES[id]?.name ?? id;

/* ── price gaps ───────────────────────────────────────────────────────────── */

/** The widest gap of each coin: buy at the lowest ask, sell at the highest bid. */
export function findGaps(markets) {
  const out = [];
  const names = Object.keys(markets);
  for (const symbol of new Set(names.flatMap((v) => [...markets[v].keys()]))) {
    let best = null;
    for (const buy of names) for (const sell of names) {
      const [a, b] = [markets[buy].get(symbol), markets[sell].get(symbol)];
      if (buy === sell || !a || !b || Math.min(a.volume, b.volume) < GAP.minVolume) continue;
      const gross = b.bid / a.ask - 1;
      if (!best || gross > best.gross) best = { symbol, buy, sell, gross, key: `gap:${symbol}:${buy}:${sell}` };
    }
    if (best) out.push(best);
  }
  return out.sort((a, b) => b.gross - a.gross);
}

/** Average price for `usd` taken from one side of a book, or null when it does not hold that much. */
export function fillPrice(side, usd) {
  let [left, amount] = [usd, 0];
  for (const [price, size] of side) {
    const take = Math.min(left, price * size);
    amount += take / price;
    left -= take;
    if (left <= 0.01) return usd / amount;
  }
  return null;
}

/**
 * Can the coin be taken out of, or sent to, this exchange? Only KuCoin says so
 * without a key. Unknown counts as no there, and for the others the age of the
 * gap has to tell.
 */
async function canMove(venue, symbol, side) {
  if (venue !== "kucoin") return true;
  const j = await getJSON(`https://api.kucoin.com/api/v3/currencies/${symbol}`, quick).catch(() => null);
  return (j?.data?.chains ?? []).some((c) => (side === "out" ? c.isWithdrawEnabled : c.isDepositEnabled) === true);
}

async function gaps(state, markets, { now, bookOf, movable }) {
  const found = findGaps(markets);
  const wide = found.filter((g) => g.gross - GAP.cost >= GAP.minNet);
  // Remembered by coin and only while it lasts, so a gap that closes and returns is a new one.
  const watched = state.view && now - state.view.at < GAP.awayMs;
  const seen = Object.fromEntries(wide.map((g) => [g.symbol, state.seen?.[g.symbol] ?? (watched ? now : now - GAP.stuckMs - 1)]));
  // A coin that could not be moved today is left alone for a day, even if its gap flickers.
  state.stuck = Object.fromEntries(Object.entries(state.stuck ?? {}).filter(([, t]) => now - t < DAY));
  for (const g of wide) if (g.gross > GAP.max || now - seen[g.symbol] > GAP.stuckMs) state.stuck[g.symbol] = now;
  const ready = wide.filter((g) => {
    return !state.stuck[g.symbol] && now - seen[g.symbol] >= GAP.seenMs && now - (state.done?.[g.symbol] ?? 0) > GAP.againMs;
  }).slice(0, 5);
  const trades = [];
  for (const g of ready) {
    const [a, b] = await Promise.all([bookOf(g.buy, g.symbol), bookOf(g.sell, g.symbol)]).catch(() => []);
    const [paid, got] = a && b ? [fillPrice(a.asks, GAP.size), fillPrice(b.bids, GAP.size)] : [];
    const net = paid && got ? got / paid - 1 - GAP.cost : -1;
    if (net < GAP.minNet || net > GAP.max) continue;
    if (!(await Promise.all([movable(g.buy, g.symbol, "out"), movable(g.sell, g.symbol, "in")])).every(Boolean)) {
      state.stuck[g.symbol] = now;
      continue;
    }
    trades.push({
      strategy: "arb_gap", symbol: g.symbol, key: `${g.key}:${now}`, due: now,
      // The money waits on both exchanges, as dollars on one and the coin on the other. So half of it earns.
      value: 1 + net / 2,
      route: { buy: g.buy, sell: g.sell },
      line: `Bought on ${venueName(g.buy)} at $${paid.toPrecision(6)} and sold on ${venueName(g.sell)} at $${got.toPrecision(6)}, ${(net * 100).toFixed(2)}% apart after fees.`,
    });
    (state.done ??= {})[g.symbol] = now;
  }
  state.seen = seen;
  state.done = Object.fromEntries(Object.entries(state.done ?? {}).filter(([, t]) => now - t < DAY));
  const fair = found.filter((g) => !state.stuck[g.symbol]);
  return { trades, view: { coins: found.length, exchanges: Object.keys(markets).map(venueName), stuck: Object.keys(state.stuck).length, best: fair.slice(0, 3).map((g) => ({ symbol: g.symbol, buy: venueName(g.buy), sell: venueName(g.sell), net: Number((g.gross - GAP.cost).toFixed(5)) })) } };
}

/* ── futures fees ─────────────────────────────────────────────────────────── */

/** Fees paid since `from`, as a share of the trade. Rows are `{ t, rate }`. */
const paidSince = (rows, from) => rows.filter((r) => r.t > from).reduce((s, r) => s + r.rate, 0);
/** What the last `days` days would pay over a year. Null without the full period. */
export function yearly(rows, days, now) {
  const since = now - days * DAY;
  return rows.some((r) => r.t <= since + DAY / 2) ? (paidSince(rows, since) / days) * 365 : null;
}

/** Value per dollar tied up: half buys the coin, half stands behind the futures bet. */
export function carryValue(pos, spot, swap) {
  const coin = spot.bid / pos.spot - 1;
  const bet = 1 - swap.ask / pos.swap;
  return 1 + (coin + bet + pos.paid - CARRY.cost) / 2;
}

const okxHistory = async (symbol) => (await okx(`/public/funding-rate-history?instId=${symbol}-USDT-SWAP&limit=100`)).map((r) => ({ t: Number(r.fundingTime), rate: Number(r.realizedRate) })).filter((r) => r.t > 0 && Number.isFinite(r.rate));

/** Fee per year at the current rate. Exchanges charge every 1, 4 or 8 hours. */
export function currentFees(rows) {
  const out = {};
  for (const r of rows) {
    const [symbol, quote, type] = String(r.instId).split("-");
    const hours = (Number(r.nextFundingTime) - Number(r.fundingTime)) / HOUR;
    if (quote === "USDT" && type === "SWAP" && r.fundingRate !== "" && tradable(symbol)) out[symbol] = (Number(r.fundingRate) / (hours > 0 && hours <= 24 ? hours : 8)) * 8760;
  }
  return out;
}

async function carry(state, { spot, swap, fees }, { now, historyOf }) {
  const open = Object.entries(state.carry ?? {});
  const [trades, kept] = [[], {}];
  for (const [key, pos] of open) {
    const [s, f] = [spot.get(pos.symbol), swap.get(pos.symbol)];
    if (!s || !f) {
      kept[key] = pos; // not answering right now, or paused
      continue;
    }
    let why = null;
    if (now - (pos.checked ?? 0) >= CARRY.checkMs) {
      const rows = await historyOf(pos.symbol).catch(() => null);
      if (rows) {
        pos.paid = Math.max(-1, paidSince(rows, pos.at));
        pos.checked = now;
        const rate = yearly(rows, 1, now);
        if (now - pos.at >= CARRY.minMs && rate !== null && rate < CARRY.leave) why = "the fee fell";
      }
    }
    if (now - pos.at >= CARRY.maxMs) why = "it was held for 30 days";
    if (f.ask / pos.swap - 1 > CARRY.maxRise) why = "the price rose too far to hold the futures side safely";
    state.index[key] = { value: carryValue(pos, s, f), at: now, ...(why ? { ended: now, why } : {}) };
    if (!why) kept[key] = pos;
  }
  const held = new Set(Object.values(kept).map((p) => p.symbol));
  const rich = Object.entries(fees).filter(([s, y]) => y >= CARRY.enter && spot.get(s)?.volume >= CARRY.minVolume && swap.get(s)?.volume >= CARRY.minVolume).sort((a, b) => b[1] - a[1]);
  for (const [symbol] of rich.slice(0, 8)) {
    if (held.has(symbol) || Object.keys(kept).length >= CARRY.maxOpen || now - (state.looked?.[symbol] ?? 0) < CARRY.checkMs) continue;
    (state.looked ??= {})[symbol] = now;
    // One high reading means little. It has to have paid for three days.
    const rate = yearly(await historyOf(symbol).catch(() => []), 3, now);
    if (rate === null || rate < CARRY.enter) continue;
    const [s, f] = [spot.get(symbol), swap.get(symbol)];
    const key = `carry:${symbol}:${now}`;
    kept[key] = { symbol, at: now, spot: s.ask, swap: f.bid, paid: 0, checked: now };
    trades.push({ strategy: "arb_carry", symbol, key, due: now + CARRY.maxMs + DAY, value: carryValue(kept[key], s, f), line: `Bought on OKX and bet the same amount on a fall with futures, which cancel out. Futures buyers have been paying ${(rate * 100).toFixed(0)}% a year.` });
  }
  state.looked = Object.fromEntries(Object.entries(state.looked ?? {}).filter(([, t]) => now - t < DAY));
  state.carry = kept;
  return { trades, view: { open: Object.keys(kept).length, best: rich.slice(0, 3).map(([symbol, y]) => ({ symbol, yearly: Number(y.toFixed(4)) })) } };
}

/* ── one pass ─────────────────────────────────────────────────────────────── */

async function versionOf(strategy) {
  const [v] = await findRows("strategy_versions", { strategy, status: "active" }, { limit: 1 });
  return v ?? insertRow("strategy_versions", { strategy, status: "active", source: "built", params: {}, model: null, onnx: null, threshold: 0, backtest: { returns: [] }, activated_at: new Date().toISOString() });
}

async function readMarkets() {
  const names = Object.keys(VENUES);
  const lists = await Promise.allSettled(names.map((v) => VENUES[v].tickers()));
  const problems = {};
  const markets = {};
  lists.forEach((r, i) => {
    if (r.status === "fulfilled" && r.value.length) markets[names[i]] = table(r.value);
    else problems[names[i]] = String(r.reason?.message ?? "no answer").slice(0, 80);
  });
  const [swap, fees] = await Promise.all([okx("/market/tickers?instType=SWAP").then((r) => table(okxTickers(r, "-USDT-SWAP"))), okx("/public/funding-rate?instId=ANY").then(currentFees)]).catch((err) => {
    problems.futures = err.message.slice(0, 80);
    return [new Map(), {}];
  });
  return { markets, swap, fees, problems };
}

/**
 * Look once at every exchange. Opens, follows and ends the shared practice trades.
 * @returns `{ opened, view, problems }`; each opened trade is ready to copy into accounts
 */
export async function runArbitrage({ now = Date.now(), read = readMarkets, bookOf = (v, s) => VENUES[v].book(s), historyOf = okxHistory, movable = canMove } = {}) {
  const { markets, swap, fees, problems = {} } = await read();
  if (!Object.keys(markets).length) throw new Error(`no exchange answered: ${JSON.stringify(problems)}`);
  const state = (await loadState(STATE)) ?? {};
  state.index = Object.fromEntries(Object.entries(state.index ?? {}).filter(([, i]) => !i.ended || now - i.ended < 7 * DAY));
  const gap = await gaps(state, markets, { now, bookOf, movable });
  const fee = await carry(state, { spot: markets.okx ?? new Map(), swap, fees }, { now, historyOf });
  const trades = [...gap.trades, ...fee.trades];
  for (const t of trades) state.index[t.key] = { value: t.value, at: now, ...(t.due <= now ? { ended: now } : {}) };
  state.view = { at: now, gaps: gap.view, fees: fee.view };
  // Saved before the trades: one without a value could never be closed, a value without a trade is harmless.
  await saveState(STATE, state);

  const ended = Object.entries(state.index).filter(([key, i]) => i.ended === now && key.startsWith("carry:")).map(([key]) => key);
  for (const key of ended) {
    const end = { due_at: new Date(now).toISOString() };
    await updateWhere("lab_trades", { token_mint: key, status: "open" }, end);
    await updateWhere("orders", { token_mint: key, status: "filled_paper" }, end);
  }
  const opened = [];
  for (const t of trades) {
    const v = await versionOf(t.strategy);
    const [row] = await insertNew("lab_trades", [{
      strategy: t.strategy, version_id: v.id, symbol: t.symbol, chain: "cex", token_mint: t.key, venue: "arb", entry_price: 1, stop_loss: null, take_profit: null,
      probability: null, features: null, evidence: { lines: [t.line], ...(t.route ? { route: t.route } : {}) }, skipped_reason: null, status: "open",
      bar_at: new Date(now).toISOString(), opened_at: new Date(now).toISOString(), due_at: new Date(t.due).toISOString(),
    }], ["version_id", "symbol", "chain", "bar_at"]);
    if (row) opened.push(row);
  }
  for (const id of ["arb_gap", "arb_carry"]) await versionOf(id);
  return { opened, ended: ended.length, view: state.view, problems };
}

/** The value of one arbitrage trade per dollar put in, or null when unknown. */
export const arbValue = async (key) => (await loadState(STATE))?.index?.[key]?.value ?? null;

/** What the last look found, for the strategies page. Null when it has stopped. */
export async function arbitrageView(now = Date.now()) {
  const view = (await loadState(STATE))?.view;
  return view && now - view.at < HOUR ? { ...view, at: new Date(view.at).toISOString() } : null;
}
