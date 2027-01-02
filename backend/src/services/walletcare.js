/**
 * Looks after everyone's Beast wallet, so nobody has to think about it:
 * notices money arriving, pays the first network fee, turns USDT into USDC,
 * keeps a little fee coin there, and reminds people who stopped halfway.
 *
 * Messages are always sent. Money is only moved while real money is open.
 */
import { config } from "../config.js";
import { esc } from "../core/telegramApi.js";
import { editSettings, everyRow, getSettings, loadState, saveState } from "../store.js";
import { isTester } from "./access.js";
import { liveExitsEnabled, liveTradingEnabled } from "./executor.js";
import { pricesOn } from "./funds.js";
import { GUARD, startUsd } from "./guard.js";
import { CHAINS, toRaw } from "./onchain/chains.js";
import { lowChains, payFirstFee } from "./onchain/feewallet.js";
import { swap } from "./onchain/swap.js";
import { balances, walletConnected, walletFor } from "./onchain/wallet.js";
import { syncSafety } from "./safety.js";
import { notice } from "./tradealerts.js";

const HOUR = 3600_000;
const usd = (n) => `$${Number(n).toFixed(2)}`;
/** Enough fee coin for one swap, when that swap is there to get more of it. */
const ONE_SWAP = 0.5;
const REFILL_BELOW = 1.5;
const REFILL_TO = 3;
/** After a swap that did not clearly work, wait this long. Its balance then shows what happened. */
const CALM_MS = 20 * 60_000;
const KEY_STEPS = [200, 500, 1000, 2500, 5000, 10_000];
const REMIND_AFTER = [24 * HOUR, 72 * HOUR];

const key = (deviceId) => `care:${deviceId}`;
const dollarsOn = (r) => (r.usdc ?? 0) + (r.usdt ?? 0);
const readable = (r) => r.usdc !== null && r.native !== null;

/** Money coming back from a sale is not a deposit. */
const tradedSince = async (deviceId, chain, since) =>
  (await everyRow("orders", { device_id: deviceId, mode: "live", venue: "dex", chain })).some((o) => ["submitting", "submitted_live", "closing"].includes(o.status) || [o.created_at, o.filled_at, o.settled_at, o.closing_at].some((t) => t && Date.parse(t) >= since));

async function arrivals(deviceId, settings, rows, state, now) {
  const since = Date.parse(state.at ?? 0) - 120_000;
  const total = rows.reduce((t, r) => t + dollarsOn(r), 0);
  for (const r of rows.filter(readable)) {
    const have = dollarsOn(r);
    const more = have - (state.seen[r.chain] ?? 0);
    state.seen[r.chain] = have;
    const swapped = (state.swaps[r.chain]?.at ?? 0) >= since;
    if (Math.abs(more) < 1 || (more < 0 && swapped) || (await tradedSince(deviceId, r.chain, since))) continue;
    if (more < 0) {
      await notice(deviceId, `💸 <b>${usd(-more)} left your Beast wallet</b>\nOn ${CHAINS[r.chain].label}. Beast can't send money out, so this was done by somebody signed in to the wallet.\nIf it was you, all is well. If not, open the app and move the rest to a wallet only you can use, now.`, "Open your wallet", "/wallet");
      continue;
    }
    const need = startUsd(r.chain);
    const next = have >= need ? "Beast is getting it ready. There is nothing else you need to do."
      : more < 20 ? `The way works, so you can send the rest now. Beast needs ${usd(need)} on ${CHAINS[r.chain].label} to start trading.`
      : `Add ${usd(need - have)} more on ${CHAINS[r.chain].label} and Beast can start trading.`;
    await notice(deviceId, `💵 <b>${usd(more)} arrived</b>\nIt is in your Beast wallet on ${CHAINS[r.chain].label}. ${next}`, "Open your wallet", "/wallet");
    state.arrived_at = new Date(now).toISOString();
    if (settings.funding) await editSettings(deviceId, ({ funding: _done, ...s }) => s);
  }
  return total;
}

/** Fees first, because nothing else works without them. @returns whether this network waits for the fee wallet */
async function prepare(deviceId, settings, r, state, prices, { swapOf, payOf, now }) {
  const c = CHAINS[r.chain];
  const wallet = walletFor(settings, r.chain);
  const busy = state.swaps[r.chain];
  if (busy && busy.status !== "filled" && now - busy.at < CALM_MS) return false;
  const run = async (kind, job) => {
    // Written down first: after a crash, the calm period still holds.
    state.swaps[r.chain] = { at: now, status: "unknown", kind };
    await saveState(key(deviceId), state);
    const done = await swapOf({ wallet, chain: r.chain, side: "BUY", minGas: c.minNative * ONE_SWAP, key: `care-${kind}-${deviceId}-${r.chain}-${now}`, ...job });
    state.swaps[r.chain] = { at: now, status: done.status, kind, hash: done.hash ?? null };
    if (done.status !== "filled") console.warn(`[care] ${kind} on ${r.chain}: ${done.reason}`);
    return done;
  };

  if (r.native < c.minNative * ONE_SWAP) {
    if (dollarsOn(r) < startUsd(r.chain)) return false;
    const fee = await payOf(deviceId, r.chain, wallet.address);
    if (fee.status === "sent" || fee.status === "unknown" || fee.status === "unread") return false;
    if (fee.status === "paid") {
      // Paid once already and used up or moved out. It is not paid twice.
      if (now - Date.parse(fee.at) < 15 * 60_000 || state.told[`gas:${r.chain}`]) return false;
      state.told[`gas:${r.chain}`] = true;
      await notice(deviceId, `⛽ <b>Your wallet needs a little ${c.native}</b>\nNetworks take their fee in their own coin, and there is none left on ${c.label}. Send about ${c.minNative * 3} ${c.native} to your Beast wallet there, and Beast does the rest.`, "Open your wallet", "/wallet");
      return false;
    }
    if (!state.told[`wait:${r.chain}`]) {
      state.told[`wait:${r.chain}`] = true;
      await notice(deviceId, `⏳ <b>We're getting your wallet ready</b>\nYour money on ${c.label} is safe and nobody has touched it. We'll message you when Beast can start.`, "Open your wallet", "/wallet");
    }
    return true;
  }
  delete state.told[`gas:${r.chain}`];

  if (r.usdt >= 1) {
    await run("usdt", { from: c.usdt, to: c.usdc, amount: toRaw(r.usdt, c.usdtDecimals) });
    return false;
  }
  const price = prices[c.native];
  if (r.native < c.minNative * REFILL_BELOW && price > 0 && r.usdc >= GUARD.minTradeUsd) {
    // A small share of the money, and never so little that the swap costs more than it brings.
    const spend = Math.min(Math.max((c.minNative * REFILL_TO - r.native) * price, 1), Math.max(r.usdc * 0.1, 1));
    await run("gas", { from: c.usdc, to: c.nativeToken, amount: toRaw(Number(spend.toFixed(2)), c.usdcDecimals) });
    return false;
  }
  if (!state.ready[r.chain] && r.native >= c.minNative && r.usdc >= startUsd(r.chain)) {
    state.ready[r.chain] = true;
    const on = settings.trading_mode === "live";
    await notice(deviceId, `✅ <b>Your wallet is ready on ${c.label}</b>\n${on ? "Beast can trade with it now. Network fees are taken care of." : "Network fees are taken care of. Open the app to let Beast trade with it."}`, "Open Beast Trader", "/");
  }
  return false;
}

async function reminders(deviceId, settings, total, state, now) {
  const w = settings.trading_wallet;
  const f = settings.funding;
  if (total >= 1 && w.backup !== true && !state.told.backup) {
    state.told.backup = true;
    await notice(deviceId, "✉️ <b>Add a backup email to your Beast wallet</b>\nIf you ever lose your Telegram account, the email is how you get back to your money. Beast can't trade real money without it.", "Add it now", "/wallet");
  }
  const step = KEY_STEPS.findLast((s) => total >= s) ?? 0;
  if (w.keys_saved !== true && step > (state.told.keys ?? 0)) {
    state.told.keys = step;
    await notice(deviceId, `🔑 <b>You now have over $${step} in your Beast wallet</b>\nSave your private keys somewhere safe and offline. With them the money stays yours, whatever happens to Telegram or to this app.\nBeast never asks for them. Anyone who does wants to steal from you.`, "Save your keys", "/wallet");
  }
  if (f && total < 1) {
    const n = f.reminded ?? 0;
    if (REMIND_AFTER[n] && now - Date.parse(f.at) >= REMIND_AFTER[n]) {
      await editSettings(deviceId, (s) => (s.funding ? { ...s, funding: { ...s.funding, reminded: n + 1 } } : null));
      await notice(deviceId, "👋 <b>You were adding money to Beast</b>\nYour place is saved. Open the app to go on where you stopped. If something was unclear, each step has a short explanation.", "Go on", "/wallet");
    }
  }
}

const money = () => liveTradingEnabled() && liveExitsEnabled() && config.network === "mainnet";

/** One person. @returns the networks where they wait for the fee wallet */
export async function careFor(deviceId, { balancesOf = balances, swapOf = swap, payOf = payFirstFee, pricesOf = () => pricesOn("binance"), open = money(), now = Date.now() } = {}) {
  const settings = (await getSettings(deviceId)) ?? {};
  if (!walletConnected(settings)) return [];
  const rows = await balancesOf({ solana: walletFor(settings, "solana").address, evm: walletFor(settings, "base").address });
  const before = (await loadState(key(deviceId))) ?? {};
  // Another wallet starts from nothing.
  const same = before.wallet === settings.trading_wallet.evm.address;
  const state = { wallet: settings.trading_wallet.evm.address, seen: {}, told: {}, ready: {}, swaps: {}, ...(same ? structuredClone(before) : {}) };
  const total = await arrivals(deviceId, settings, rows, state, now);
  await reminders(deviceId, settings, total, state, now);
  const waiting = [];
  if (open && (await isTester(deviceId))) {
    const prices = await pricesOf().catch(() => ({}));
    for (const r of rows.filter((x) => readable(x) && dollarsOn(x) >= 1)) {
      try {
        if (await prepare(deviceId, settings, r, state, prices, { swapOf, payOf, now })) waiting.push(r.chain);
      } catch (err) {
        console.warn(`[care] ${r.chain}: ${err.message}`);
      }
    }
  }
  // What a swap changes is not a deposit: dollars went out, or changed their name.
  await saveState(key(deviceId), { ...state, waiting, at: new Date(now).toISOString() });
  return waiting;
}

/** What the wallet page says about getting ready. */
export const careState = async (deviceId) => {
  const s = await loadState(key(deviceId));
  return { waiting: s?.waiting ?? [], ready: Object.keys(s?.ready ?? {}) };
};

/** Everybody, then a word to the admin when the fee wallet runs low. */
export async function careForAll({ each, tellAdmins }) {
  const safety = await syncSafety();
  const open = money() && safety.ok && !safety.exitsHalted;
  const waiting = new Set();
  const people = (await everyRow("device_settings", {}, { order: "device_id.asc" })).filter((r) => walletConnected(r.settings)).map((r) => r.device_id);
  const done = await each(async (d) => { for (const chain of await careFor(d, { open })) waiting.add(chain); }, people);
  for (const l of await lowChains(waiting)) {
    await tellAdmins(`⛽ <b>The fee wallet ${l.left ? "is running low" : "is empty"} on ${esc(l.label)}</b>\n${l.left ? `About ${l.left} first fees are left.` : "New people there have to wait."} Send some ${esc(l.symbol)} to:\n<code>${esc(l.address)}</code>`);
  }
  return { ...done, waiting: [...waiting] };
}
