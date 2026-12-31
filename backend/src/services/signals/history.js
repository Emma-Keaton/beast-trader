/** Old posts of a public Telegram channel, newest first, from its web preview. */
import { parseChannelHtml } from "./sources.js";

export async function channelHistory(name, { since, maxPages = 200, known = 0, fetchFn = fetch } = {}) {
  const posts = new Map();
  let before = "";
  for (let page = 0; page < maxPages; page++) {
    let html = "";
    for (let i = 1; ; i++) {
      try {
        const res = await fetchFn(`https://t.me/s/${name}${before ? `?before=${before}` : ""}`, { redirect: "manual", signal: AbortSignal.timeout(20_000), headers: { "user-agent": "Mozilla/5.0 (compatible; feed reader)" } });
        if (res.status >= 300 && res.status < 400) return []; // no public page
        if (!res.ok) throw new Error(`${res.status}`);
        html = await res.text();
        break;
      } catch (err) {
        if (i >= 4) throw new Error(`${name}: ${err.message}`, { cause: err });
        await new Promise((r) => setTimeout(r, 1500 * i));
      }
    }
    // Every post counts for finding the next page, not only those with text.
    const ids = [...html.matchAll(/data-post="[^"/]+\/(\d+)"/g)].map((m) => Number(m[1]));
    if (!ids.length) break;
    const read = parseChannelHtml(html);
    for (const p of read) posts.set(p.id, p);
    const first = Math.min(...ids);
    if (first <= Math.max(1, known) || (read.length && read[0].at < since) || String(first) === String(before)) break;
    before = first;
  }
  return [...posts.values()].filter((p) => p.at >= since).sort((a, b) => a.at.localeCompare(b.at));
}
