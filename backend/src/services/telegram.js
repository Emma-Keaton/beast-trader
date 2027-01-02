/** The Telegram bot: command handlers, signal messages and its one-time setup. */
import { config } from "../config.js";
import { telegramIdentity } from "../auth.js";
import { callTelegram, esc, openApp, sendMessage } from "../core/telegramApi.js";
import { signedUsd } from "./tradealerts.js";
import { deleteRow, editSettings, ensureUser, everyRow, findRows, getSettings, insertNew, loadState, saveState, updateWhere } from "../store.js";
import { recentMovements } from "./marketflow.js";
import { withHome } from "./homechain.js";
import { coinKey, placeName, whereOf, worthTelling } from "./movers.js";
import { performers } from "./performers.js";
import { marketSnapshot } from "./snapshot.js";
import { research } from "./research.js";
import { setTradingMode } from "./gate.js";
import { setKillSwitch, syncSafety } from "./safety.js";
import { BLOCKED, isAdmin, isBlocked, record } from "./access.js";
import { executeSignal, ingest, prefsOf, savePrefs } from "./signals/pipeline.js";
import { resolveSource } from "./signals/sources.js";

const usd = (n) => `$${Number(n ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: Math.abs(Number(n)) < 1 ? 6 : 2 })}`;
const compact = (n) => `$${Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n)}`;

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
    ...(signal.status === "proposed" ? openApp("Review it", "/trades") : {}),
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
const signedPct = (n) => `${n > 0 ? "+" : ""}${Number(n).toFixed(1)}%`;
const flowLine = (m) => m.kind.endsWith("_move")
  ? `${m.side === "up" ? "🟢" : "🔴"} <b>${esc(m.symbol)}</b> ${signedPct(m.detail?.price_change_pct ?? 0)} in ${m.detail?.hours === 1 ? "an hour" : "a day"} <i>(${esc(whereOf(m))})</i>`
  : m.kind.endsWith("_spike") ? `• <b>${esc(m.symbol)}</b> ${esc(m.detail?.times_normal ?? "")}× its usual trading, mostly ${m.side === "buy" ? "buying" : "selling"} <i>(${esc(whereOf(m))})</i>`
  : `• <b>${esc(m.symbol)}</b> ${compact(m.amount_usd)} ${FLOW_WORD[m.side] ?? esc(m.side)} <i>(${esc(whereOf(m))})</i>`;

/** Tell people who want it about the new movements worth knowing, from every exchange and chain. */
export async function notifyMovements(movements) {
  if (!movements.length || !config.telegram.botToken) return 0;
  const now = Date.now();
  const told = Object.fromEntries(Object.entries((await loadState("moves_told")) ?? {}).filter(([, at]) => now - at < DAY));
  const top = await withHome(worthTelling(movements, told, { now }));
  if (!top.length) return 0;
  await saveState("moves_told", { ...told, ...Object.fromEntries(top.map((m) => [coinKey(m), now])) });
  const users = (await everyone()).filter((r) => r.device_id.startsWith("tg:") && prefsOf(r.settings).notify_whales);
  const text = `🐋 <b>Big moves</b>\n${top.map(flowLine).join("\n")}`;
  // Telegram allows about 30 messages a second across all chats.
  for (let i = 0; i < users.length; i += 25) {
    await Promise.allSettled(users.slice(i, i + 25).map((u) => sendMessage(u.device_id.slice(3), text, openApp("See them", "/discover/moves"))));
    if (i + 25 < users.length) await new Promise((r) => setTimeout(r, 1000));
  }
  return users.length;
}

const HELP = `<b>Beast Trader</b>
Practice mode is on by default: no real money moves.

Tap the button below to open the app. Paste or forward any trading signal and I'll read it.

/analyze SOL – what the model thinks
/scan solana – top movers on a chain
/top – top performers on exchanges and every chain
/whales – latest big movements
/signals – recent signals
/sources – channels you follow
/addsource @channel – follow a public channel
/removesource @channel
/auto on|off – trade clear signals automatically
/mode – practice or live
/status – safety and settings
/wallet – set up a trading wallet or exchange
/daily – your last 24 hours
/alerts – choose which messages I send`;

const DAY = 24 * 3600_000;

/** One user's last 24 hours, or null when nothing happened. */
export async function dailySummary(deviceId) {
  const since = Date.now() - DAY;
  const orders = await findRows("orders", { device_id: deviceId }, { limit: 500 });
  const lines = [];
  // Practice and real results are never added together.
  for (const [mode, name] of [["live", "LIVE"], ["paper", "Practice"]]) {
    const mine = orders.filter((o) => (o.mode === "live" ? "live" : "paper") === mode);
    const opened = mine.filter((o) => /^(filled|settled)/.test(o.status ?? "") && Date.parse(o.created_at) >= since).length;
    const done = mine.filter((o) => o.settled_at && Date.parse(o.settled_at) >= since).sort((a, b) => b.pnl_usd - a.pnl_usd);
    if (!opened && !done.length) continue;
    lines.push(`<b>${name}</b>: ${opened} opened, ${done.length} finished`);
    if (!done.length) continue;
    const wins = done.filter((o) => Number(o.pnl_usd) > 0).length;
    lines.push(`Result ${signedUsd(done.reduce((t, o) => t + Number(o.pnl_usd ?? 0), 0))} · ${wins} of ${done.length} won`);
    lines.push(`Best ${esc(done[0].symbol)} ${signedUsd(done[0].pnl_usd)}, worst ${esc(done.at(-1).symbol)} ${signedUsd(done.at(-1).pnl_usd)}`);
  }
  return lines.length ? `📊 <b>Your last 24 hours</b>\n${lines.join("\n")}` : null;
}

const everyone = () => everyRow("device_settings", {}, { order: "device_id.asc" });

/** Send the summary to everyone who wants it and had activity. */
export async function sendDailySummaries() {
  if (!config.telegram.botToken) return { sent: 0 };
  const users = (await everyone()).filter((r) => r.device_id.startsWith("tg:") && prefsOf(r.settings).notify_daily);
  let sent = 0;
  for (let i = 0; i < users.length; i += 20) {
    const results = await Promise.allSettled(
      users.slice(i, i + 20).map(async (u) => {
        const text = await dailySummary(u.device_id);
        if (text) await sendMessage(u.device_id.slice(3), text, openApp());
        return Boolean(text);
      }),
    );
    sent += results.filter((r) => r.value).length;
    if (i + 20 < users.length) await new Promise((r) => setTimeout(r, 1000));
  }
  return { sent, users: users.length };
}

/** Point the bot at this server and give it its commands and app button. Safe to repeat. */
export async function setupBot() {
  const { botToken, webhookSecret, webAppUrl } = config.telegram;
  const missing = [!botToken && "BOT_TOKEN", !webhookSecret && "TELEGRAM_WEBHOOK_SECRET", !config.publicUrl && "PUBLIC_URL", !webAppUrl && "WEB_APP_URL"].filter(Boolean);
  if (missing.length) return { ok: false, missing };
  const webhook = `${config.publicUrl}/api/telegram/webhook`;
  // Read before it is reset below: this is Telegram's own record of whether messages were getting here.
  const was = (await callTelegram("getWebhookInfo", {}).catch(() => null))?.result ?? {};
  const before = { url: was.url ?? null, waiting: was.pending_update_count ?? null, error: was.last_error_message ?? null, error_at: was.last_error_date ? new Date(was.last_error_date * 1000).toISOString() : null };
  await callTelegram("setWebhook", { url: webhook, secret_token: webhookSecret, allowed_updates: ["message", "channel_post", "callback_query"] });
  await callTelegram("setMyCommands", { commands: BOT_COMMANDS });
  await callTelegram("setChatMenuButton", { menu_button: { type: "web_app", text: "Open app", web_app: { url: webAppUrl } } });
  await Promise.all(config.telegram.adminIds.map(showAdminCommands));
  // Only BotFather can switch the main app on. With it, links and the bot's profile open the app without a chat.
  const me = (await callTelegram("getMe", {}).catch(() => null))?.result;
  return { ok: true, webhook, app: webAppUrl, main_app: Boolean(me?.has_main_web_app), bot: me?.username ?? null, before };
}

/** List the admin commands in the admin's own chat only. Telegram refuses until they have pressed Start. */
const showAdminCommands = (chatId) =>
  callTelegram("setMyCommands", { commands: [...ADMIN_COMMANDS, ...BOT_COMMANDS], scope: { type: "chat", chat_id: Number(chatId) } })
    .catch((err) => console.warn("[bot] admin commands not listed:", err.message));

const UNKNOWN = "I don't know that command. Try /help";

const ALERTS = { signals: "notify_signals", trades: "notify_trades", whales: "notify_whales", daily: "notify_daily" };

const COMMANDS = {
  async start({ deviceId, userId }) {
    const settings = await getSettings(deviceId);
    if (!settings) await ensureUser(deviceId);
    if (isAdmin(deviceId)) await showAdminCommands(userId);
    return { text: `<b>Welcome to Beast Trader</b>\nYou are signed in, using ${settings?.trading_mode === "live" ? "real" : "practice"} money. Tap the button to open the app.\n\n/help shows what you can do in this chat.`, ...openApp() };
  },
  help: async () => ({ text: HELP, ...openApp() }),

  wallet: async () => ({
    text: `<b>Connect an account</b>

<b>For on-chain coins:</b> a trading wallet. The app walks you through it:
1. Create it (about a minute, no app to install)
2. Send it a little USDC from Phantom, MetaMask or an exchange
3. Give Beast Trader permission to swap, and nothing else

<b>For exchange coins:</b> add an exchange key under Account. Create it with <b>spot trading only</b> and <b>withdrawals switched off</b>.

Never send a key, password or recovery phrase in this chat. We will never ask for one.`,
    ...openApp("Set up my wallet", "/account/wallet"),
  }),
  apikeys: (ctx) => COMMANDS.wallet(ctx),
  settings: async (ctx) => ({ text: await COMMANDS.status(ctx), ...openApp("Open Settings", "/account") }),

  daily: async ({ deviceId }) => (await dailySummary(deviceId)) ?? "No trades in the last 24 hours.",

  async alerts({ arg, deviceId }) {
    const [, name, value] = /^(\w+)\s+(on|off)$/i.exec(arg) ?? [];
    const key = name && Object.hasOwn(ALERTS, name.toLowerCase()) ? ALERTS[name.toLowerCase()] : null;
    const prefs = key ? (await savePrefs(deviceId, { [key]: /on/i.test(value) })).prefs : prefsOf(await getSettings(deviceId));
    return `<b>Alerts</b>\n${Object.entries(ALERTS).map(([n, k]) => `• ${n}: ${prefs[k] ? "on" : "off"}`).join("\n")}\n\nChange one with, for example, /alerts whales off`;
  },

  async admin(ctx) {
    // Before anyone is set up, the owner needs to know what to do. Afterwards others learn nothing.
    if (!config.telegram.adminIds.length) return `No admin is set up yet. Your Telegram id is <code>${ctx.userId}</code>`;
    if (!isAdmin(ctx.deviceId)) return UNKNOWN;
    return { text: `${await COMMANDS.status(ctx)}\n\n/kill on stops new trades for everyone. Stop losses keep working.\n/kill all also stops selling.\n/kill off resumes trading.`, ...openApp("Open the admin page", "/admin") };
  },

  async analyze({ arg, deviceId }) {
    if (!/^[A-Za-z0-9]{2,12}$/.test(arg)) return "Usage: /analyze SOL";
    const snap = await marketSnapshot({ symbol: arg });
    if (!snap) return "I couldn't find that coin.";
    const { prediction: p } = await research({ ...snap, device_id: deviceId });
    return `<b>${esc(snap.symbol)}</b> ${usd(snap.price_usd)}\n${esc(p.signal)} · ${Math.round(p.confidence * 100)}% confidence\n${esc(p.reason ?? p.rationale ?? "")}`;
  },

  async scan({ arg }) {
    const chain = (arg || "solana").toLowerCase();
    const found = await performers("24h", 40);
    const rows = (chain === "cex" ? found.exchange : found.onchain.filter((t) => t.chain === chain)).slice(0, 8);
    if (!rows.length) return `Nothing notable on ${esc(chain)} right now. Try cex, solana, base, ethereum, bsc, arbitrum, polygon or avalanche.`;
    return `<b>Top movers: ${esc(placeName(chain))}</b>\n${rows.map((t) => `• <b>${esc(t.symbol)}</b> ${usd(t.price_usd)} (${Number(t.change_24h ?? 0).toFixed(1)}%)`).join("\n")}`;
  },

  async top() {
    const { exchange, onchain } = await performers("24h", 20);
    const line = (t) => `• <b>${esc(t.symbol)}</b> ${signedPct(t.change_24h)} at ${usd(t.price_usd)}${t.home_chain ? ` <i>(${esc(t.home_chain)})</i>` : ""}`;
    const parts = [["Listed on exchanges", await withHome(exchange.slice(0, 5))], ...[...new Set(onchain.map((t) => t.chain))].map((c) => [placeName(c), onchain.filter((t) => t.chain === c).slice(0, 3)])].filter(([, rows]) => rows.length);
    if (!parts.length) return "No risers found right now. Try again in a few minutes.";
    return { text: `<b>Top performers, last 24 hours</b>\n\n${parts.map(([name, rows]) => `<b>${esc(name)}</b>\n${rows.map(line).join("\n")}`).join("\n\n")}\n\nA coin that rose a lot can fall just as fast.`, ...openApp("Choose coins", "/discover") };
  },

  async whales() {
    const rows = await recentMovements({ limit: 12 });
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
      const { ref, name } = await resolveSource("channel", arg);
      const [row] = await insertNew("signal_sources", [newSource(deviceId, "channel", ref, name)], ["device_id", "source_type", "source_ref"]);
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
      await editSettings(deviceId, (s) => ({ ...s, trading_mode: "paper" }));
      const held = (await findRows("orders", { device_id: deviceId, status: "filled_live" }, { limit: 100 })).length;
      return `Practice mode is on. No real orders will be sent.${held ? `\n\n⚠️ You still hold ${held === 1 ? "1 real trade" : `${held} real trades`}. I stop watching them until you go back to live, stop losses included. Sell them first if you want to be out.` : ""}`;
    }
    if (want.startsWith("live")) {
      // Real money needs the same explicit second step here as in the web app.
      if (want !== "live confirm") return "Live mode places real orders with real money. To continue, send: /mode live confirm";
      const r = await setTradingMode(deviceId, "live");
      if (!r.ok) return `Not ready for live trading:\n${(r.readiness?.failures ?? []).map((f) => `• ${esc(f.detail)}`).join("\n")}`;
      await editSettings(deviceId, (s) => ({ ...s, trading_mode: "live" }));
      return "Live mode is on. Real orders can now be placed.";
    }
    return `You are in <b>${settings.trading_mode === "live" ? "LIVE" : "practice"}</b> mode. Change it with /mode paper or /mode live.`;
  },

  async status({ deviceId }) {
    const [safety, settings] = await Promise.all([syncSafety(), getSettings(deviceId)]);
    const p = prefsOf(settings);
    return `Trading: ${safety.halted ? `⛔ halted (${esc(safety.reason)})` : "✅ allowed"}\nMode: ${settings?.trading_mode === "live" ? "LIVE" : "practice"}\nAutomatic: ${p.auto_trade ? "on" : "off"} (min ${Math.round(p.min_confidence * 100)}%, max ${usd(p.max_position_usd)})`;
  },

  async kill({ arg, deviceId }) {
    if (!isAdmin(deviceId)) return "Only an admin can do that.";
    const what = arg.toLowerCase();
    if (!["on", "all", "off"].includes(what)) return "Usage: /kill on (no new trades), /kill all (no selling either) or /kill off (resume)";
    await setKillSwitch(what !== "off", deviceId, "", { exits: what === "all" });
    await record(deviceId, `safety:${{ on: "stop", all: "stop_all", off: "resume" }[what]}`, null, { from: "bot" });
    return { on: "⛔ New trades are halted for everyone. Stop losses and targets still work.", all: "⛔ All trading is halted for everyone, selling included.", off: "✅ Trading has resumed." }[what];
  },

  /** Telegram ids are not secret, but people have no easy way to see their own. */
  id: async ({ userId }) => `Your Telegram id is <code>${userId}</code>`,
};

const ADMIN_COMMANDS = [
  { command: "admin", description: "Open the admin page" },
  { command: "kill", description: "Stop trades for everyone: on, all or off" },
];

export const BOT_COMMANDS = [
  ["analyze", "What the model thinks of a coin"], ["scan", "Top movers on a chain"], ["top", "Top performers everywhere"], ["whales", "Latest big movements"],
  ["signals", "Recent signals"], ["sources", "Channels you follow"], ["addsource", "Follow a public channel"],
  ["auto", "Automatic trading on or off"], ["mode", "Practice or live"], ["status", "Safety and settings"],
  ["wallet", "Connect an exchange or wallet"], ["daily", "Your last 24 hours"], ["alerts", "Choose your alerts"], ["help", "Open the app and see all commands"],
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
    if (await isBlocked(deviceId)) return reply(cb.from.id, BLOCKED);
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
  if (await isBlocked(deviceId)) return reply(msg.chat.id, BLOCKED);
  const cmd = /^\/([a-z]+)(?:@\w+)?(?:\s+([\s\S]*))?$/i.exec(text);
  if (cmd) {
    const run = Object.hasOwn(COMMANDS, cmd[1].toLowerCase()) ? COMMANDS[cmd[1].toLowerCase()] : null;
    const out = run ? await run({ arg: (cmd[2] ?? "").trim(), deviceId, userId: msg.from.id }) : UNKNOWN;
    const { text: body, ...extra } = typeof out === "string" ? { text: out } : out;
    return reply(msg.chat.id, body, extra);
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
  const found = (await Promise.all(refs.filter(Boolean).map((source_ref) => everyRow("signal_sources", { source_type: type, source_ref, is_active: true })))).flat();
  const blocked = await Promise.all(found.map((s) => isBlocked(s.device_id)));
  const subs = found.filter((_, i) => !blocked[i]);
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
