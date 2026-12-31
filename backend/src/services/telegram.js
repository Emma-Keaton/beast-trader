/** Telegram Bot API: outgoing messages and the command handlers. */
import { config } from "../config.js";
import { telegramIdentity } from "../auth.js";
import { deleteRow, findRows, getSettings, insertNew, putSettings, updateWhere } from "../store.js";
import { recentMovements } from "./marketflow.js";
import { chainMovers } from "./data.js";
import { marketSnapshot } from "./snapshot.js";
import { research } from "./research.js";
import { setTradingMode } from "./gate.js";
import { setKillSwitch, syncSafety } from "./safety.js";
import { executeSignal, ingest, prefsOf, savePrefs } from "./signals/pipeline.js";
import { resolveSource } from "./signals/sources.js";

export const esc = (s) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
const usd = (n) => `$${Number(n ?? 0).toLocaleString("en-US", { maximumFractionDigits: Number(n) < 1 ? 6 : 2 })}`;
const compact = (n) => `$${Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n)}`;
const isAdmin = (id) => config.telegram.adminIds.includes(String(id));

export async function callTelegram(method, body) {
  if (!config.telegram.botToken) return null;
  const res = await fetch(`https://api.telegram.org/bot${config.telegram.botToken}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  // The URL holds the token, so errors carry only the method and status.
  if (!res.ok) throw new Error(`telegram ${method}: ${res.status}`);
  return res.json();
}

export const sendMessage = (chatId, text, extra = {}) =>
  callTelegram("sendMessage", { chat_id: chatId, text, parse_mode: "HTML", link_preview_options: { is_disabled: true }, ...extra });

/** Describe an interpreted signal, with a button when there is something to decide. */
export function signalMessage({ signal, order, reason }) {
  const s = signal.structured;
  if (signal.kind === "whale") {
    return { text: `🐋 <b>${esc(s.symbol ?? "Whale move")}</b>: ${compact(s.whale.amount_usd)} ${esc(s.whale.flow)}` };
  }
  if (signal.kind !== "trade") return { text: "I couldn't find a trade in that message." };
  const lines = [
    `${s.side === "sell" ? "🔴 SELL" : s.side === "buy" ? "🟢 BUY" : "❔"} <b>${esc(s.symbol ?? "unknown coin")}</b>`,
    `Entry: ${s.entry.length ? s.entry.map(usd).join(" – ") : "market"}`,
    `Stop: ${s.stop_loss === null ? "not given" : usd(s.stop_loss)}`,
    `Targets: ${s.take_profits.length ? s.take_profits.map(usd).join(", ") : "not given"}`,
    `Score: ${Math.round(signal.confidence * 100)}% (clarity and source record, not odds of profit)`,
  ];
  if (order) lines.push("", signal.status === "executed" ? `✅ ${order.mode === "live" ? "LIVE" : "Practice"} order: ${esc(order.status)}` : `⛔ ${esc(order.note)}`);
  else if (reason ?? signal.status_reason) lines.push("", esc(reason ?? signal.status_reason));
  const open = signal.status === "new";
  return {
    text: lines.join("\n"),
    ...(open ? { reply_markup: { inline_keyboard: [[{ text: "Trade this", callback_data: `x:${signal.id}` }, { text: "Ignore", callback_data: `i:${signal.id}` }]] } } : {}),
  };
}

/** Tell a Telegram user about an interpreted signal. Browser-only users have no chat. */
export async function notifySignal(deviceId, result) {
  if (!deviceId.startsWith("tg:") || result.duplicate || result.signal.kind !== "trade") return;
  if (!prefsOf(await getSettings(deviceId)).notify_signals) return;
  const { text, ...extra } = signalMessage(result);
  await sendMessage(deviceId.slice(3), text, extra);
}

const FLOW_WORD = { buy: "bought", sell: "sold", inflow: "moved to an exchange", outflow: "left an exchange", transfer: "transferred" };
const flowLine = (m) => `• <b>${esc(m.symbol)}</b> ${compact(m.amount_usd)} ${FLOW_WORD[m.side] ?? esc(m.side)} <i>(${esc(m.chain)})</i>`;

/** Alert opted-in users to the largest new movements, at most once per pass. */
export async function notifyMovements(movements, { minUsd = 5_000_000, max = 5 } = {}) {
  const top = movements.filter((m) => m.amount_usd >= minUsd || (m.kind === "dex_spike" && m.amount_usd >= 250_000)).sort((a, b) => b.amount_usd - a.amount_usd).slice(0, max);
  if (!top.length || !config.telegram.botToken) return 0;
  const users = (await findRows("device_settings", {}, { limit: 1000 })).filter((r) => r.device_id.startsWith("tg:") && prefsOf(r.settings).notify_whales);
  const text = `🐋 <b>Big moves</b>\n${top.map(flowLine).join("\n")}`;
  // Telegram allows about 30 messages a second across all chats.
  for (let i = 0; i < users.length; i += 25) {
    await Promise.allSettled(users.slice(i, i + 25).map((u) => sendMessage(u.device_id.slice(3), text)));
    if (i + 25 < users.length) await new Promise((r) => setTimeout(r, 1000));
  }
  return users.length;
}

const HELP = `<b>Beast Trader</b>
Practice mode is on by default: no real money moves.

Paste or forward any trading signal and I'll read it.

/analyze SOL – what the model thinks
/scan solana – top movers on a chain
/whales – latest big movements
/signals – recent signals
/sources – channels you follow
/addsource @channel – follow a public channel
/removesource @channel
/auto on|off – trade clear signals automatically
/mode – practice or live
/status – safety and settings`;

const COMMANDS = {
  start: async () => HELP,
  help: async () => HELP,

  async analyze({ arg, deviceId }) {
    if (!/^[A-Za-z0-9]{2,12}$/.test(arg)) return "Usage: /analyze SOL";
    const snap = await marketSnapshot({ symbol: arg });
    if (!snap) return "I couldn't find that coin.";
    const { prediction: p } = await research({ ...snap, device_id: deviceId });
    return `<b>${esc(snap.symbol)}</b> ${usd(snap.price_usd)}\n${esc(p.signal)} · ${Math.round(p.confidence * 100)}% confidence\n${esc(p.reason ?? p.rationale ?? "")}`;
  },

  async scan({ arg }) {
    const chain = (arg || "solana").toLowerCase();
    const rows = await chainMovers(chain, 8);
    if (!rows.length) return `Nothing notable on ${esc(chain)} right now.`;
    return `<b>Top movers: ${esc(chain)}</b>\n${rows.map((t) => `• <b>${esc(t.symbol)}</b> ${usd(t.price_usd)} (${Number(t.change_24h ?? 0).toFixed(1)}%)`).join("\n")}`;
  },

  async whales() {
    const rows = await recentMovements({ limit: 10 });
    return rows.length ? `<b>Latest big movements</b>\n${rows.map(flowLine).join("\n")}` : "No large movements recorded yet.";
  },

  async signals({ deviceId }) {
    const rows = await findRows("ai_signals", { device_id: deviceId, kind: "trade" }, { limit: 8 });
    if (!rows.length) return "No signals yet. Paste one, or follow a channel with /addsource.";
    return `<b>Recent signals</b>\n${rows.map((r) => `• ${esc(r.side ?? "?").toUpperCase()} <b>${esc(r.symbol ?? "?")}</b> ${Math.round(r.confidence * 100)}% – ${esc(r.status)}`).join("\n")}`;
  },

  async sources({ deviceId }) {
    const rows = await findRows("signal_sources", { device_id: deviceId });
    if (!rows.length) return "You follow no sources yet. Try /addsource @channel";
    return `<b>Your sources</b>\n${rows.map((s) => `• ${esc(s.source_name)} – ${s.winning_signals}/${s.settled_signals} won${s.last_error ? ` ⚠️ ${esc(s.last_error)}` : ""}`).join("\n")}`;
  },

  async addsource({ arg, deviceId }) {
    try {
      const type = arg.startsWith("https://") && !/^https:\/\/t\.me\//.test(arg) ? "website" : "channel";
      const { ref, name } = await resolveSource(type, arg);
      const [row] = await insertNew("signal_sources", [newSource(deviceId, type, ref, name)], ["device_id", "source_type", "source_ref"]);
      return row ? `Following ${esc(name)}. New posts are read every couple of minutes.` : `You already follow ${esc(name)}.`;
    } catch (err) {
      return esc(err.message);
    }
  },

  async removesource({ arg, deviceId }) {
    const ref = arg.replace(/^@/, "").toLowerCase();
    if (ref) await deleteRow("signal_sources", deviceId, { source_ref: ref });
    return ref ? `No longer following ${esc(arg)}.` : "Usage: /removesource @channel";
  },

  async auto({ arg, deviceId }) {
    if (!/^(on|off)$/i.test(arg)) return "Usage: /auto on or /auto off";
    const { prefs } = await savePrefs(deviceId, { auto_trade: /on/i.test(arg) });
    return prefs.auto_trade ? `Automatic trading is on for signals scoring ${Math.round(prefs.min_confidence * 100)}% or more, up to ${usd(prefs.max_position_usd)} each.` : "Automatic trading is off.";
  },

  async mode({ arg, deviceId }) {
    const settings = (await getSettings(deviceId)) ?? {};
    const want = arg.toLowerCase();
    if (want === "paper" || want === "practice") {
      await putSettings(deviceId, { ...settings, trading_mode: "paper" });
      return "Practice mode is on. No real orders will be sent.";
    }
    if (want.startsWith("live")) {
      // Real money needs the same explicit second step here as in the web app.
      if (want !== "live confirm") return "Live mode places real orders with real money. To continue, send: /mode live confirm";
      const r = await setTradingMode(deviceId, "live");
      if (!r.ok) return `Not ready for live trading:\n${(r.readiness?.failures ?? []).map((f) => `• ${esc(f.detail)}`).join("\n")}`;
      await putSettings(deviceId, { ...settings, trading_mode: "live" });
      return "Live mode is on. Real orders can now be placed.";
    }
    return `You are in <b>${settings.trading_mode === "live" ? "LIVE" : "practice"}</b> mode. Change it with /mode paper or /mode live.`;
  },

  async status({ deviceId }) {
    const [safety, settings] = await Promise.all([syncSafety(), getSettings(deviceId)]);
    const p = prefsOf(settings);
    return `Trading: ${safety.halted ? `⛔ halted (${esc(safety.reason)})` : "✅ allowed"}\nMode: ${settings?.trading_mode === "live" ? "LIVE" : "practice"}\nAutomatic: ${p.auto_trade ? "on" : "off"} (min ${Math.round(p.min_confidence * 100)}%, max ${usd(p.max_position_usd)})`;
  },

  async kill({ arg, userId }) {
    if (!isAdmin(userId)) return "Only an admin can do that.";
    if (!/^(on|off)$/i.test(arg)) return "Usage: /kill on (halt all trading) or /kill off (resume)";
    const halt = /on/i.test(arg);
    await setKillSwitch(halt, `tg:${userId}`);
    return halt ? "⛔ All trading is halted for everyone." : "✅ Trading has resumed.";
  },
};

export const BOT_COMMANDS = [
  ["analyze", "What the model thinks of a coin"], ["scan", "Top movers on a chain"], ["whales", "Latest big movements"],
  ["signals", "Recent signals"], ["sources", "Channels you follow"], ["addsource", "Follow a public channel"],
  ["auto", "Automatic trading on or off"], ["mode", "Practice or live"], ["status", "Safety and settings"],
].map(([command, description]) => ({ command, description }));

export function newSource(deviceId, type, ref, name) {
  return { device_id: deviceId, source_type: type, source_ref: ref, source_name: name, is_active: true, settled_signals: 0, winning_signals: 0, total_pnl_pct: 0 };
}

const reply = (chatId, text, extra = {}) => ({ method: "sendMessage", chat_id: chatId, text: text.slice(0, 4000), parse_mode: "HTML", link_preview_options: { is_disabled: true }, ...extra });

/**
 * Handle one update. Returns a Bot API call to send as the webhook response,
 * which saves a round trip, or null.
 */
export async function handleUpdate(update) {
  const post = update.channel_post;
  if (post) return fanOut("channel", [post.chat.username?.toLowerCase(), String(post.chat.id)], post);

  const cb = update.callback_query;
  if (cb) {
    const [, action, id] = /^([xi]):([0-9a-f-]{36})$/.exec(cb.data ?? "") ?? [];
    const deviceId = telegramIdentity(cb.from.id);
    callTelegram("answerCallbackQuery", { callback_query_id: cb.id }).catch(() => {});
    if (!action) return null;
    if (action === "i") {
      const [hit] = await updateWhere("ai_signals", { id, device_id: deviceId, status: "new" }, { status: "ignored", status_reason: "ignored by you" });
      return reply(cb.from.id, hit ? "Ignored." : "That signal has already been handled.");
    }
    const [signal] = await findRows("ai_signals", { id, device_id: deviceId }, { limit: 1 });
    if (!signal) return reply(cb.from.id, "I can't find that signal.");
    const { text, ...extra } = signalMessage(await executeSignal(deviceId, signal, { confirmed: true }));
    return reply(cb.from.id, text, extra);
  }

  const msg = update.message;
  const text = msg?.text ?? msg?.caption;
  if (!text || !msg.from || msg.from.is_bot) return null;
  // In a group the bot only listens. Settings are personal, so commands are private.
  if (msg.chat.type !== "private") return fanOut("group", [String(msg.chat.id)], msg);

  const deviceId = telegramIdentity(msg.from.id);
  const cmd = /^\/([a-z]+)(?:@\w+)?(?:\s+([\s\S]*))?$/i.exec(text);
  if (cmd) {
    const run = Object.hasOwn(COMMANDS, cmd[1].toLowerCase()) ? COMMANDS[cmd[1].toLowerCase()] : null;
    return reply(msg.chat.id, run ? await run({ arg: (cmd[2] ?? "").trim(), deviceId, userId: msg.from.id }) : "I don't know that command. Try /help");
  }
  // Pasted text is shown back for a decision, even when automatic trading is on.
  const result = await ingest({ deviceId, text, sourceType: "telegram", dedupeKey: `msg:${msg.chat.id}:${msg.message_id}`, postedAt: (msg.forward_origin?.date ?? msg.date) * 1000, autoExecute: false });
  if (result.duplicate) return null;
  const { text: out, ...extra } = signalMessage(result);
  return reply(msg.chat.id, out, extra);
}

/** Deliver one channel or group post to everyone following it. */
async function fanOut(type, refs, msg) {
  const text = msg.text ?? msg.caption;
  if (!text) return null;
  const subs = (await Promise.all(refs.filter(Boolean).map((source_ref) => findRows("signal_sources", { source_type: type, source_ref, is_active: true }, { limit: 500 })))).flat();
  const username = msg.chat.username?.toLowerCase();
  // Same key the poller uses, so a post seen both ways counts once.
  const dedupeKey = type === "channel" && username ? `channel:${msg.chat.username}/${msg.message_id}` : `${type}:${msg.chat.id}/${msg.message_id}`;
  await Promise.all(
    subs.map(async (source) => {
      const r = await ingest({ deviceId: source.device_id, text, sourceType: type, source, dedupeKey, postedAt: msg.date * 1000 });
      await notifySignal(source.device_id, r).catch((e) => console.warn("[telegram] notify failed:", e.message));
    }),
  );
  return null;
}
