/** The Telegram Bot API and the buttons that open the Mini App. No app logic here. */
import { config } from "../config.js";

export const esc = (s) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);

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

/** A button that opens the Mini App on a page. Empty when no HTTPS address is configured, which Telegram requires. */
export function openApp(label = "Open Beast Trader", path = "/") {
  const base = config.telegram.webAppUrl;
  return base ? { reply_markup: { inline_keyboard: [[{ text: label, web_app: { url: base + path } }]] } } : {};
}
