/**
 * Fetching the sources a user follows.
 *
 *  - channel: Telegram's own public web preview (t.me/s/<name>). No API key and
 *    no bot membership needed, but only public channels have one.
 *  - group:   pushed to us by the bot, never polled.
 *
 * Only sources that can be read for free are offered.
 */
import { everyRow, updateRow } from "../../store.js";
import { blockedUsers } from "../access.js";
import { ingest } from "./pipeline.js";

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decode = (s) =>
  s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (m, d, h, n) => {
    const code = d ? Number(d) : h ? parseInt(h, 16) : null;
    if (code !== null) return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    return ENT[n.toLowerCase()] ?? m;
  });
const plain = (html) => decode(html.replace(/<br\s*\/?>|<\/p>/gi, "\n").replace(/<[^>]+>/g, "")).trim();

export function parseChannelHtml(html) {
  const out = [];
  for (const block of html.split(/(?=<div class="tgme_widget_message_wrap)/)) {
    const id = /data-post="([^"]+)"/.exec(block)?.[1];
    const at = /<time[^>]+datetime="([^"]+)"/.exec(block)?.[1];
    const body = /<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/.exec(block)?.[1];
    if (id && at && body) out.push({ id, at, text: plain(body) });
  }
  return out;
}

const PAGE = (ref) => `https://t.me/s/${ref}`;

/** The channel's public page, or null when it has none: private, a group, or no such name. */
async function publicPage(ref, fetchFn = fetch) {
  // The name is checked before it gets here, and a redirect is Telegram saying there is no such page.
  const res = await fetchFn(PAGE(ref), { redirect: "manual", signal: AbortSignal.timeout(8000), headers: { "user-agent": "Mozilla/5.0 (compatible; feed reader)" } });
  if (res.status >= 300 && res.status < 400) return null;
  if (!res.ok) throw new Error(`Telegram answered ${res.status}`);
  return res.text();
}

/**
 * Validate what the user typed, and that we can read it, so nobody follows a
 * source that only ever gives errors. Returns `{ ref, name }` or throws a readable error.
 */
export async function resolveSource(type, input, { fetchFn = fetch } = {}) {
  if (type !== "channel") throw new Error("only public Telegram channels can be followed");
  const ref = /^(?:https?:\/\/)?(?:web\.telegram\.org\/[ak]\/#@?|t\.me\/(?:s\/)?|@)?([A-Za-z]\w{3,31})\/?$/.exec(String(input ?? "").trim())?.[1]?.toLowerCase();
  if (!ref) throw new Error("enter a public channel name, like @channelname");
  // Telegram being slow is not the user's mistake, so only a clear no is refused.
  const page = await publicPage(ref, fetchFn).catch(() => "");
  if (page === null) throw new Error(`@${ref} has no public page, so it cannot be read. Only public channels work, not groups or private channels.`);
  return { ref, name: `@${ref}` };
}

export async function fetchPosts(ref) {
  const page = await publicPage(ref);
  if (page === null) throw new Error("this channel is no longer public");
  return parseChannelHtml(page);
}

/**
 * Poll every active channel once. Each distinct one is fetched once
 * however many users follow it.
 */
export async function pollSources({ fetchFn = fetchPosts, onResult = async () => {}, maxAgeMs = 60 * 60_000 } = {}) {
  const blocked = await blockedUsers();
  const rows = (await everyRow("signal_sources", { is_active: true, source_type: "channel" })).filter((s) => !blocked[s.device_id]);
  const groups = Map.groupBy(rows, (s) => s.source_ref);
  const out = { sources: groups.size, posts: 0, signals: 0, failed: 0 };

  const work = [...groups.values()];
  const worker = async () => {
    for (let subs; (subs = work.shift()); ) {
      const { source_type, source_ref } = subs[0];
      let posts;
      let error = null;
      try {
        posts = (await fetchFn(source_ref)).filter((p) => Date.now() - Date.parse(p.at) < maxAgeMs);
      } catch (err) {
        out.failed++;
        error = err.message.slice(0, 200);
        posts = [];
      }
      for (const source of subs) {
        await updateRow("signal_sources", source.id, { last_polled_at: new Date().toISOString(), last_error: error });
        for (const p of posts) {
          // Posts from before the user followed the source are history, not signals.
          if (Date.parse(p.at) < Date.parse(source.created_at)) continue;
          const r = await ingest({ deviceId: source.device_id, text: p.text, sourceType: source_type, source, dedupeKey: `${source_type}:${p.id}`, postedAt: p.at });
          if (r.duplicate) continue;
          out.posts++;
          if (r.signal.kind === "trade") out.signals++;
          await onResult(source.device_id, r).catch((e) => console.warn("[signals] notify failed:", e.message));
        }
      }
    }
  };
  await Promise.all(Array.from({ length: 5 }, worker));
  return out;
}
