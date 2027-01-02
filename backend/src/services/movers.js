/**
 * Which market moves are worth telling people about.
 *
 * Judged by kind, not by dollars alone: stablecoins change hands in tens of
 * millions all day, so one dollar bar for everything shows nothing but USDT and USDC.
 */
import { CHAIN_PROFILES } from "../ml/chains.js";

export const isStable = (symbol) => /^(USD.*|.*USD|DAI|FRAX|EUR.*|TUSD|PAX|PAXG|XAUT|ERC20)$/.test(symbol);
export const placeName = (chain) => (chain === "cex" ? "exchanges" : (CHAIN_PROFILES[chain]?.label ?? chain));
const VENUE = { binance: "Binance", okx: "OKX", coinbase: "Coinbase", gate: "Gate.io", hyperliquid: "Hyperliquid" };
/** The chain a coin is on, and the exchange when one was named: "Solana", "Bitcoin, on OKX". */
export function whereOf(m) {
  if (m.chain !== "cex") return placeName(m.chain);
  const exchange = VENUE[m.source];
  if (!m.home_chain) return exchange ? `on ${exchange}` : "on exchanges";
  return exchange ? `${m.home_chain}, on ${exchange}` : m.home_chain;
}

const HOUR = 3600_000;
const SAME_COIN_AGAIN = 6 * HOUR;
const FLOOR = { cex_trade: 1_000_000, open_bets: 20_000_000, whale_transfer: 5_000_000, cex_spike: 500_000, dex_spike: 100_000, cex_move: 0, dex_move: 0 };
const STABLE_FLOOR = 100_000_000;

const row = (r) => ({ token_amount: null, from_address: null, to_address: null, detail: null, ...r, amount_usd: Number(r.amount_usd.toFixed(2)) });

/** A coin whose price ran far in a day, or in the last hour on-chain. Null when it did not. */
export function priceMove(t, now = Date.now()) {
  const cex = t.chain === "cex";
  if (isStable(t.symbol) || !(t.volume >= (cex ? 1_000_000 : 250_000))) return null;
  const hour = !cex && Math.abs(t.change_1h) >= 15;
  const pct = hour ? t.change_1h : t.change_24h;
  // Past 1000% it is nearly always a broken price or a trap.
  if (!(Math.abs(pct) >= (hour ? 15 : cex ? 10 : 40)) || Math.abs(pct) > 1000) return null;
  const slot = Math.floor(now / ((hour ? 4 : 12) * HOUR));
  return row({
    kind: cex ? "cex_move" : "dex_move", symbol: t.symbol, chain: t.chain, side: pct > 0 ? "up" : "down", amount_usd: t.volume,
    to_address: t.address ?? null, tx_hash: `move:${t.pool ?? t.symbol}:${hour ? "1h" : "24h"}:${slot}`, source: cex ? "exchanges" : "pools",
    detail: { price_change_pct: Number(pct.toFixed(1)), hours: hour ? 1 : 24, price: t.price, liquidity_usd: t.liquidity ?? null }, ts: new Date(now).toISOString(),
  });
}

/** The strongest few of each place, so one busy chain can't hide the others. */
export function strongest(moves, { up = 3, down = 1 } = {}) {
  const out = [];
  for (const chain of new Set(moves.map((m) => m.chain))) {
    const here = moves.filter((m) => m.chain === chain).sort((a, b) => Math.abs(b.detail.price_change_pct) - Math.abs(a.detail.price_change_pct));
    out.push(...here.filter((m) => m.side === "up").slice(0, up), ...here.filter((m) => m.side === "down").slice(0, down));
  }
  return out;
}

export const coinKey = (m) => `${m.chain}:${m.to_address && m.kind.startsWith("dex") ? m.to_address : m.symbol}`;

/**
 * What to send to the chat: price moves first, a coin at most once in six hours,
 * at most two from any one chain, and one stablecoin transfer if it is enormous.
 */
export function worthTelling(moves, told = {}, { max = 8, now = Date.now() } = {}) {
  const ok = moves.filter((m) => {
    if (now - (told[coinKey(m)] ?? 0) < SAME_COIN_AGAIN) return false;
    return m.amount_usd >= (isStable(m.symbol) ? STABLE_FLOOR : FLOOR[m.kind] ?? Infinity);
  });
  const rank = (m) => (isStable(m.symbol) ? 2 : m.kind.endsWith("_move") ? 0 : 1);
  const size = (m) => Math.abs(m.detail?.price_change_pct ?? 0);
  ok.sort((a, b) => rank(a) - rank(b) || (rank(a) === 0 ? size(b) - size(a) : b.amount_usd - a.amount_usd));
  const [out, coins, perPlace] = [[], new Set(), {}];
  for (const m of ok) {
    const place = isStable(m.symbol) ? "stable" : m.chain;
    const limit = place === "stable" ? 1 : place === "cex" ? 3 : 2;
    if (out.length >= max || coins.has(coinKey(m)) || (perPlace[place] ?? 0) >= limit) continue;
    coins.add(coinKey(m));
    perPlace[place] = (perPlace[place] ?? 0) + 1;
    out.push(m);
  }
  return out;
}
