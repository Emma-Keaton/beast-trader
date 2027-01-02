/** Tells Telegram users what the app did on its own. Signals have their own message in telegram.js. */
import { getSettings } from "../store.js";
import { esc, openApp, sendMessage } from "../core/telegramApi.js";

const usd = (n) => `$${Number(n ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: Math.abs(Number(n)) < 1 ? 6 : 2 })}`;
export const signedUsd = (n) => `${Number(n) < 0 ? "-" : "+"}${usd(Math.abs(Number(n)))}`;
const modeName = (o) => (o.mode === "live" ? "LIVE" : "Practice");

const OUTCOME = {
  filled_paper: "✅ Practice trade placed",
  filled_live: "✅ LIVE trade filled",
  submitted_live: "⏳ LIVE order sent, not confirmed yet",
  unfilled_live: "➖ LIVE order did not fill",
  live_failed: "⚠️ LIVE order failed",
};

/** A trade alert must never break or fail the trade itself. */
async function alert(deviceId, text, extra) {
  if (!String(deviceId).startsWith("tg:")) return;
  try {
    if ((await getSettings(deviceId))?.signals?.notify_trades === false) return;
    await sendMessage(deviceId.slice(3), text, extra);
  } catch (err) {
    console.warn("[alerts] not sent:", err.message);
  }
}

/** About the person's own money, so it is sent even when trade messages are switched off. `text` is ready-made HTML. */
export async function notice(deviceId, text, label = "Open Beast Trader", path = "/") {
  if (!String(deviceId).startsWith("tg:")) return;
  await sendMessage(deviceId.slice(3), text, openApp(label, path)).catch((err) => console.warn("[alerts] not sent:", err.message));
}

/** Refused orders are left out: the same refusal can repeat every few minutes. */
export async function alertOrder(deviceId, o) {
  const title = OUTCOME[o?.status];
  if (!title) return;
  const lines = [`<b>${title}</b>`, o.venue === "arb" ? `Arbitrage on <b>${esc(o.symbol)}</b> · ${usd(o.notional_usd)}\n${esc(o.rationale)}` : `${esc(o.side)} <b>${esc(o.symbol)}</b> · ${usd(o.notional_usd)} at ${usd(o.filled_price ?? o.limit_price)}`];
  if (o.mode === "live" && o.status !== "filled_live" && o.note) lines.push(esc(o.note));
  await alert(deviceId, lines.join("\n"), openApp("See the trade", "/trades/open"));
}

export async function alertSettled(deviceId, o) {
  const icon = Number(o.pnl_usd) > 0 ? "🟢" : "🔴";
  await alert(deviceId, `${icon} <b>${modeName(o)} trade result: ${signedUsd(o.pnl_usd)}</b>\n${o.venue === "arb" ? "Arbitrage on" : esc(o.side)} ${esc(o.symbol)} · ${(o.pnl_pct * 100).toFixed(2)}% after fees${o.venue === "arb" && o.rationale ? `\n${esc(o.rationale)}` : ""}`, openApp("See the trade", "/trades/finished"));
}

/** An automatic sale that did not go through needs the user's attention. */
export async function alertTrouble(deviceId, o) {
  if (o.venue === "arb") {
    return alert(deviceId, `⚠️ <b>Real-money arbitrage has stopped</b>\n${esc(o.symbol)}: ${esc(o.note)}.\nNothing more is traded this way until you have checked and switched it on again.`, openApp("Open strategies", "/ai"));
  }
  await alert(deviceId, `⚠️ <b>${esc(o.symbol)} was not sold</b>\n${esc(o.note)}\nThe app keeps trying every minute.`, openApp("See the trade", "/trades/open"));
}

/** Something is wrong with the AI model this person connected. */
export async function alertModel(deviceId, text) {
  await alert(deviceId, `⚠️ <b>Your AI model stopped working</b>\n${esc(text)}\nTrading goes on as usual. Only its weekly ideas are missing.`, openApp("Fix it", "/account/ai"));
}

export async function alertProposal(deviceId, p) {
  await alert(deviceId, `✍️ <b>A trade is waiting for you</b>\n${esc(p.side)} <b>${esc(p.symbol)}</b> · ${usd(p.notional_usd)} of ${p.plan?.mode === "paper" ? "practice" : "REAL"} money\nIt expires in about 15 minutes.`, openApp("Review it", "/trades"));
}
