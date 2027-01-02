/**
 * The limits that protect real money, on top of the trading rules a person
 * chose themselves. They are shares of what the person has, so they fit a small
 * account and a large one.
 *
 * Losses are counted on finished trades. Money put in or taken out is neither a
 * win nor a loss.
 */
import { editSettings, everyRow, getSettings } from "../store.js";
import { isTester } from "./access.js";
import { funds } from "./funds.js";
import { notice } from "./tradealerts.js";

export const GUARD = {
  /** What it takes to begin. A trade is a tenth of the money, and the smallest trade is $5. */
  startUsd: 50,
  /** Network fees on Ethereum are higher, so it takes more there. */
  ethereumUsd: 200,
  perTrade: 0.1,
  dayLoss: 0.05,
  totalLoss: 0.2,
  minTradeUsd: 5,
};
export const startUsd = (chain) => (chain === "ethereum" ? GUARD.ethereumUsd : GUARD.startUsd);
/** After a start, a loss that does not pause trading must not end it either. */
const goOnUsd = (chain) => startUsd(chain) * (1 - GUARD.totalLoss);

const usd = (n) => `$${Number(n).toFixed(2)}`;
export const perTradeUsd = (total) => Math.floor(Math.max(GUARD.minTradeUsd, total * GUARD.perTrade) * 100) / 100;

/** The dollars free to spend where a trade would happen. Undefined: nothing connected there. Null: not known. */
export function freeAt(money, venue, chain) {
  if (venue !== "dex") return money.free?.cex;
  const there = (money.sources ?? []).filter((s) => s.chain === chain);
  if (!there.length) return undefined;
  return there.some((s) => s.ok) ? there.reduce((t, s) => t + (s.free_usd ?? 0), 0) : null;
}
const totalAt = (money, chain) => (money.sources ?? []).filter((s) => s.ok && s.chain === chain).reduce((t, s) => t + s.total_usd, 0);

async function lostSince(deviceId, since) {
  const done = await everyRow("orders", { device_id: deviceId, mode: "live", status: "settled" }, { since: ["settled_at", since] });
  return Math.max(0, -done.reduce((t, o) => t + (Number(o.pnl_usd) || 0), 0));
}

/** Stop buying until the person says to go on. */
async function pauseForLoss(deviceId, lost, share) {
  let first = false;
  await editSettings(deviceId, (s) => {
    first = !s.loss_pause;
    return first ? { ...s, loss_pause: { at: new Date().toISOString(), lost_usd: Number(lost.toFixed(2)), share: Number(share.toFixed(3)) } } : null;
  });
  if (first) await notice(deviceId, `⏸ <b>Beast has stopped buying</b>\nYour real-money trades have lost ${usd(lost)}, about ${Math.round(share * 100)}% of your money. Open trades are still watched and sold at their limits.\nNothing new is bought until you say so.`, "Look at it", "/");
}

/** The person has seen the loss and wants to go on. The count starts again just after now, so the last loss is not in it. */
export const goOn = (deviceId) => editSettings(deviceId, ({ loss_pause: _seen, ...s }) => ({ ...s, loss_since: new Date(Date.now() + 1).toISOString() }));

/**
 * May this account buy with real money right now?
 * @param ctx `{ settings, notionalUsd, chain, byHand, pair }`; `pair` is a trade that buys and sells at once
 * @returns checks in the shape of the trade gate
 */
export async function moneyChecks(deviceId, { settings, notionalUsd, chain, byHand, pair }, { fundsOf = funds, now = Date.now() } = {}) {
  const out = [];
  const add = (name, passed, detail) => out.push({ name, passed: Boolean(passed), detail });
  add("approved", await isTester(deviceId), "real money is open to invited testers only for now");
  add("loss_pause", !settings.loss_pause, "buying is paused after a loss, until you choose to go on");
  add("switched_on", byHand || settings.autopilot !== false, "you paused Beast, so it buys nothing new");
  if (out.some((c) => !c.passed)) return out;

  const money = await fundsOf(deviceId, settings).catch(() => null);
  const total = money?.total_usd;
  add("balance_known", Number.isFinite(total), "your balance can't be read right now, so nothing is bought");
  if (!Number.isFinite(total)) return out;
  // On Ethereum the money has to be on Ethereum.
  const counted = chain === "ethereum" ? totalAt(money, chain) : total;
  add("enough_money", counted >= goOnUsd(chain), `you have ${usd(counted)}${chain === "ethereum" ? " on Ethereum" : ""}, and Beast needs about ${usd(startUsd(chain))} to trade sensibly`);
  // Buying and selling the same amount at the same moment is not a bet on the price.
  if (!pair) add("share_cap", notionalUsd <= perTradeUsd(total) + 0.01, `${usd(notionalUsd)} for one trade, and the most is a tenth of your money, ${usd(perTradeUsd(total))}`);

  const [today, ever] = await Promise.all([lostSince(deviceId, `${new Date(now).toISOString().slice(0, 10)}T00:00:00`), lostSince(deviceId, settings.loss_since ?? "2000-01-01")]);
  const share = (lost) => (lost > 0 ? lost / (total + lost) : 0);
  add("day_loss", share(today) < GUARD.dayLoss, `you have lost ${usd(today)} today, and Beast stops buying for the day at ${GUARD.dayLoss * 100}% of your money`);
  const over = share(ever) >= GUARD.totalLoss;
  add("total_loss", !over, `your trades have lost ${Math.round(share(ever) * 100)}% of your money, so buying is paused until you choose to go on`);
  if (over) await pauseForLoss(deviceId, ever, share(ever));
  return out;
}

/** What the home page says about these limits. */
export async function guardView(deviceId, settings, money) {
  const total = money?.total_usd;
  return {
    approved: await isTester(deviceId),
    paused: settings.loss_pause ?? null,
    start_usd: GUARD.startUsd,
    enough: Number.isFinite(total) ? total >= goOnUsd() : null,
    per_trade_usd: Number.isFinite(total) ? perTradeUsd(total) : null,
  };
}

/** The most one real purchase may use: the share of the money, and what is free there. Null when not known. */
export async function purchaseCap(deviceId, settings, venue, chain, { fundsOf = funds } = {}) {
  const money = await fundsOf(deviceId, settings ?? (await getSettings(deviceId)) ?? {}).catch(() => null);
  if (!Number.isFinite(money?.total_usd)) return { cap: null, free: null };
  return { cap: perTradeUsd(money.total_usd), free: freeAt(money, venue, chain) };
}
