/**
 * Requests to an address a user typed.
 *
 * Without limits, anybody could make this server call its own host's private
 * network and read the answer. So: https only, public addresses only (checked
 * at the moment of connecting, so a name can't change its answer in between),
 * no redirects, and a cap on size and time.
 */
import dns from "node:dns";
import https from "node:https";
import net from "node:net";

const blocked = new net.BlockList();
for (const [a, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4]]) blocked.addSubnet(a, bits, "ipv4");

/** IPv6 is allowed only where public addresses are handed out, minus the ranges that wrap an IPv4 address. */
const global6 = new net.BlockList();
global6.addSubnet("2000::", 3, "ipv6");
const wrapped6 = new net.BlockList();
for (const [a, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]]) wrapped6.addSubnet(a, bits, "ipv6");

export function isPublicAddress(ip) {
  const kind = net.isIP(ip);
  if (kind === 4) return !blocked.check(ip, "ipv4");
  return kind === 6 && global6.check(ip, "ipv6") && !wrapped6.check(ip, "ipv6");
}

const refuse = () => Object.assign(new Error("that address is not public"), { code: "bad_address" });

function publicLookup(host, options, done) {
  dns.lookup(host, { ...options, all: true }, (err, found) => {
    if (err) return done(err);
    if (!found.length || !found.every((f) => isPublicAddress(f.address))) return done(refuse());
    return options.all ? done(null, found) : done(null, found[0].address, found[0].family);
  });
}

/** The address as it will be called, or null when it can't be used. */
export function cleanAddress(text) {
  let u;
  try {
    u = new URL(String(text).trim());
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (u.protocol !== "https:" || u.username || u.password || u.search || u.hash) return null;
  if (net.isIP(host) ? !isPublicAddress(host) : !host.includes(".") || /\.(local|internal|localhost|lan|home|arpa)\.?$/i.test(host)) return null;
  const path = u.pathname.replace(/\/+$/, "").replace(/\/(chat\/completions|models)$/, "");
  return `${u.origin}${path || "/v1"}`;
}

const MAX_BYTES = 4_000_000;

/** As much of `fetch` as this feature needs. */
export function safeFetch(url, { method = "GET", headers = {}, body, signal } = {}) {
  return new Promise((resolve, reject) => {
    if (!cleanAddress(url)) return reject(refuse());
    const req = https.request(url, { method, headers: { ...headers, ...(body ? { "Content-Length": Buffer.byteLength(body) } : {}) }, lookup: publicLookup, signal, agent: false }, (res) => {
      const parts = [];
      let size = 0;
      res.on("data", (d) => {
        size += d.length;
        if (size > MAX_BYTES) req.destroy(new Error("the answer is too large"));
        else parts.push(d);
      });
      res.on("error", reject);
      res.on("end", () => {
        const text = Buffer.concat(parts).toString("utf8");
        resolve({ status: res.statusCode, ok: res.statusCode >= 200 && res.statusCode < 300, text: async () => text });
      });
    });
    req.on("error", reject);
    req.end(body);
  });
}
