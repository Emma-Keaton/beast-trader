/**
 * New coins on every chain Beast trades on, for people and for the strategies.
 *
 * Thousands of coins are made every hour and nearly all are worthless within
 * minutes. So this list starts at one hour old, and holds only coins with enough
 * money in their pool to sell again and a clean safety check.
 */
import { getJSON } from "../core/http.js";
import { profileFor } from "../ml/chains.js";
import { loadState, saveState } from "../store.js";
import { listedCoins } from "./bars.js";
import { dedupeBestPair, normalisePair } from "./data.js";
import { CHAINS, isTokenAddress } from "./onchain/chains.js";
import { checkToken } from "./onchain/tokencheck.js";
import { isStable } from "./movers.js";

const HOUR = 3600_000;
const DAY = 24 * HOUR;
export const MAX_AGE_DAYS = 14;
const MIN_VOLUME_USD = 20_000;
/** A huge pool that hardly trades is usually filled with the maker's own worthless coins. */
const MIN_TURNOVER = 0.05;
/** The pool search allows 10,000 free requests a month: seven chains once an hour is half of it. */
const SEARCH_EVERY = 55 * 60_000;
const SEARCH_GAP_MS = 6500; // and ten a minute
const PER_CHAIN = 15;
/** The safety service is free too, and refuses more than about thirty a minute. */
const MAX_CHECKS = 15;
const CHECK_GAP_MS = 2500;
const CHECK_AGAIN = 6 * HOUR;
const STATE = "new_coins";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const keyOf = (chain, address) => `${chain}:${chain === "solana" ? address : address.toLowerCase()}`;

/** Both sides of every recent pool. Which one is new is decided by age, later. */
export function candidates(pools, chain) {
  const seen = new Set();
  for (const p of pools ?? []) {
    for (const t of p.tokens ?? []) if (isTokenAddress(chain, t.id) && t.id !== CHAINS[chain].usdc) seen.add(t.id);
  }
  return [...seen].slice(0, 2 * PER_CHAIN);
}

/** One coin from all its pools, or null when it is not new, or too small to sell again. */
export function newCoin(pairs, chain, address, now = Date.now()) {
  const same = (a) => (chain === "solana" ? a === address : String(a).toLowerCase() === address.toLowerCase());
  const own = (pairs ?? []).filter((p) => p.chainId === chain && same(p.baseToken?.address));
  // An old coin gets new pools all the time. Its first pool tells its age.
  const born = Math.min(...(pairs ?? []).map((p) => Number(p.pairCreatedAt)).filter((t) => t > 0));
  const age = now - born;
  if (!own.length || !(age >= HOUR && age <= MAX_AGE_DAYS * DAY)) return null;
  const coin = normalisePair(dedupeBestPair(own)[0]);
  if (!(coin?.price_usd > 0) || !coin.symbol || isStable(coin.symbol)) return null;
  if (!(coin.liquidity_usd >= profileFor(chain).minLiquidityUsd) || !(coin.volume_h24 >= Math.max(MIN_VOLUME_USD, MIN_TURNOVER * coin.liquidity_usd))) return null;
  return { ...coin, address, born_at: new Date(born).toISOString() };
}

/** Uses a listed coin's ticker at another price, so it is a copy meant to be mistaken for it. */
export const isCopy = (coin, listed) => listed[coin.symbol]?.price > 0 && Math.abs(coin.price_usd / listed[coin.symbol].price - 1) > 0.1;

/** One from each chain in turn, so a busy chain does not use up all the safety checks. */
function inTurn(coins) {
  const place = {};
  return coins.map((c) => [(place[c.chain] = (place[c.chain] ?? 0) + 1), c]).sort((a, b) => a[0] - b[0]).map(([, c]) => c);
}

async function search(now, chains) {
  const out = {};
  const after = Math.floor((now - MAX_AGE_DAYS * DAY) / 1000);
  for (const chain of chains) {
    if (Object.keys(out).length) await wait(SEARCH_GAP_MS);
    const url = `https://api.dexpaprika.com/networks/${chain}/pools/search?created_after=${after}&liquidity_usd_min=100000&volume_usd_24h_min=${MIN_VOLUME_USD}&limit=50&order_by=volume_usd_24h&sort=desc`;
    out[chain] = await getJSON(url, { retries: 0, timeoutMs: 12_000 }).then((j) => candidates(j.results, chain)).catch((err) => (console.warn(`[new] ${chain}:`, err.message), null));
  }
  return out;
}

/**
 * Find new coins about once an hour, and refresh the ones found on every call.
 * @returns how many are listed and how many failed the safety check
 */
export async function collectNewCoins({ now = Date.now(), find = search, pairsOf = pairs, safe = checkToken, listed: prices, gapMs = CHECK_GAP_MS } = {}) {
  const old = (await loadState(STATE)) ?? {};
  const found = { ...old.found };
  const searched = { ...old.searched };
  const due = Object.keys(CHAINS).filter((c) => !(now - searched[c] < SEARCH_EVERY));
  if (due.length) {
    for (const [chain, list] of Object.entries(await find(now, due))) {
      // A chain that did not answer keeps what was found before, and is asked again next time.
      if (list) [found[chain], searched[chain]] = [list, now];
    }
  }

  const exchange = prices ?? (await listedCoins().catch(() => ({})));
  const coins = [];
  const queue = Object.entries(found).flatMap(([chain, list]) => list.map((a) => [chain, a]));
  const rows = [];
  await Promise.all(Array.from({ length: 10 }, async () => {
    for (let next; (next = queue.shift()); ) {
      const [chain, a] = next;
      rows.push(newCoin(await pairsOf(chain, a).catch(() => null), chain, a, now));
    }
  }));
  for (const chain of Object.keys(CHAINS)) {
    coins.push(...rows.filter((c) => c?.chain === chain && !isCopy(c, exchange)).sort((a, b) => b.volume_h24 - a.volume_h24).slice(0, PER_CHAIN));
  }
  // Every source down looks the same as no new coins anywhere. Keep the last list, which shows its age.
  if (!coins.length && old.coins?.length && now - old.at < 2 * HOUR) return { listed: old.coins.length, unsafe: old.unsafe, kept: true };

  const checks = {};
  let used = 0;
  for (const c of inTurn(coins)) {
    const key = keyOf(c.chain, c.address);
    const known = old.checks?.[key];
    if (known && now - known.at < CHECK_AGAIN) checks[key] = known;
    else if (used++ < MAX_CHECKS) {
      if (used > 1) await wait(gapMs);
      const risks = await safe(c.chain, c.address).catch(() => null);
      // Not answered is not the same as unsafe. It is asked again next time, and not listed until then.
      if (risks && !risks.includes("it could not be safety-checked")) checks[key] = { at: now, risks };
    }
  }
  const listed = coins.filter((c) => checks[keyOf(c.chain, c.address)]?.risks.length === 0);
  const unsafe = coins.filter((c) => checks[keyOf(c.chain, c.address)]?.risks.length > 0).length;
  await saveState(STATE, { at: now, searched, found, checks, unsafe, coins: listed });
  return { listed: listed.length, unsafe, unchecked: coins.length - listed.length - unsafe };
}

const pairs = (chain, address) => getJSON(`https://api.dexscreener.com/token-pairs/v1/${chain}/${address}`, { retries: 0 });

/** The saved list, youngest first. Empty once it is too old to trust. */
export async function newCoins(now = Date.now()) {
  const s = await loadState(STATE);
  const fresh = s && now - s.at < 2 * HOUR;
  return {
    at: s?.at ? new Date(s.at).toISOString() : null,
    unsafe: fresh ? s.unsafe : 0,
    coins: fresh ? [...s.coins].sort((a, b) => Date.parse(b.born_at) - Date.parse(a.born_at)) : [],
  };
}
