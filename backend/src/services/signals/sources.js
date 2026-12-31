/**
 * Fetching the sources a user follows.
 *
 *  - channel: Telegram's own public web preview (t.me/s/<name>). No API key and
 *    no bot membership needed, but only public channels have one.
 *  - group:   pushed to us by the bot, never polled.
 *  - website: any RSS or Atom feed.
 *
 * X/Twitter is not offered: it has no free read API.
 */
import dns from "node:dns/promises";
import net from "node:net";
import { findRows, updateRow } from "../../store.js";
import { ingest } from "./pipeline.js";

const MAX_BYTES = 1_000_000;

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

export function parseFeed(xml) {
  const out = [];
  for (const [, item] of xml.matchAll(/<(?:item|entry)[\s>]([\s\S]*?)<\/(?:item|entry)>/gi)) {
    const tag = (t) =>
      new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`, "i").exec(item)?.[1]?.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
    const at = Date.parse(tag("pubDate") ?? tag("published") ?? tag("updated") ?? "");
    const title = plain(tag("title") ?? "");
    if (!title || !Number.isFinite(at)) continue;
    const id = tag("guid") ?? tag("id") ?? tag("link") ?? title;
    out.push({ id: id.trim().slice(0, 300), at: new Date(at).toISOString(), text: `${title}\n${plain(plain(tag("description") ?? tag("summary") ?? ""))}`.slice(0, 4000) });
  }
  return out;
}

const blocked = new net.BlockList();
for (const [ip, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]]) blocked.addSubnet(ip, bits, "ipv4");

/** Only globally routable addresses. IPv6 is limited to 2000::/3 outside tunnels. */
export function isPublicIp(ip) {
  if (net.isIPv4(ip)) return !blocked.check(ip, "ipv4");
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (mapped) return isPublicIp(mapped);
  return net.isIPv6(ip) && /^[23]/.test(ip) && !/^(2001:0?:|2002:|2001:db8:)/i.test(ip);
}

/**
 * Users choose these URLs and our server fetches them, so an address that
 * resolves to our own network or a cloud metadata service must be refused, on
 * every redirect as well as the first request.
 */
export async function assertPublicUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("that is not a valid URL");
  }
  if (url.protocol !== "https:" || url.username || (url.port && url.port !== "443")) throw new Error("the feed must be a plain https URL");
  const addrs = await dns.lookup(url.hostname, { all: true }).catch(() => []);
  if (!addrs.length || !addrs.every((a) => isPublicIp(a.address))) throw new Error("that address cannot be reached");
  return url;
}

async function fetchText(raw) {
  let next = raw;
  for (let hop = 0; hop < 4; hop++) {
    const url = await assertPublicUrl(next);
    const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(8000), headers: { "user-agent": "Mozilla/5.0 (compatible; feed reader)" } });
    if (res.status >= 300 && res.status < 400) {
      next = new URL(res.headers.get("location") ?? "", url).href;
      continue;
    }
    if (!res.ok) throw new Error(`the source answered ${res.status}`);
    const chunks = [];
    let size = 0;
    for await (const c of res.body) {
      size += c.length;
      if (size > MAX_BYTES) break;
      chunks.push(c);
    }
    return Buffer.concat(chunks).toString("utf8");
  }
  throw new Error("too many redirects");
}

/** Validate what the user typed. Returns `{ ref, name }` or throws a readable error. */
export async function resolveSource(type, input) {
  const v = String(input ?? "").trim();
  if (type === "channel") {
    const ref = /^(?:https?:\/\/)?(?:t\.me\/(?:s\/)?|@)?([A-Za-z]\w{3,31})\/?$/.exec(v)?.[1]?.toLowerCase();
    if (!ref) throw new Error("enter a public channel name, like @channelname");
    return { ref, name: `@${ref}` };
  }
  if (type === "website") {
    const url = await assertPublicUrl(v);
    return { ref: url.href, name: url.hostname };
  }
  if (type === "twitter") throw new Error("X has no free API, so it cannot be followed. Use a Telegram channel or an RSS feed.");
  throw new Error("source type must be channel or website");
}

export async function fetchPosts(type, ref) {
  return type === "channel" ? parseChannelHtml(await fetchText(`https://t.me/s/${ref}`)) : parseFeed(await fetchText(ref));
}

/**
 * Poll every active source once. Each distinct channel or feed is fetched once
 * however many users follow it.
 */
export async function pollSources({ fetchFn = fetchPosts, onResult = async () => {}, maxAgeMs = 60 * 60_000 } = {}) {
  const rows = (await findRows("signal_sources", { is_active: true }, { limit: 1000 })).filter((s) => s.source_type !== "group");
  const groups = Map.groupBy(rows, (s) => `${s.source_type}|${s.source_ref}`);
  const out = { sources: groups.size, posts: 0, signals: 0, failed: 0 };

  const work = [...groups.values()];
  const worker = async () => {
    for (let subs; (subs = work.shift()); ) {
      const { source_type, source_ref } = subs[0];
      let posts;
      let error = null;
      try {
        posts = (await fetchFn(source_type, source_ref)).filter((p) => Date.now() - Date.parse(p.at) < maxAgeMs);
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
