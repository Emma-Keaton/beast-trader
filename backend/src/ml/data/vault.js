/**
 * Private file storage on Supabase, for training data too large for the
 * database. The free plan holds 1 GB of files, up to 50 MB each.
 */
import { config, usingSupabase } from "../../config.js";

const BUCKET = "training";
/** Every request here can safely be sent twice, so a dropped connection or a busy server is tried again. */
async function call(path, init = {}, tries = 4) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(`${config.supabaseUrl}/storage/v1/${path}`, {
        ...init,
        headers: { apikey: config.supabaseKey, Authorization: `Bearer ${config.supabaseKey}`, ...init.headers },
        signal: AbortSignal.timeout(120_000),
      });
      if (res.status < 500 || i >= tries) return res;
    } catch (err) {
      if (i >= tries) throw err;
    }
    await new Promise((r) => setTimeout(r, 500 * 2 ** i));
  }
}
const failed = async (what, res) => new Error(`storage ${what}: ${res.status} ${(await res.text()).slice(0, 200)}`);

export const vaultReady = usingSupabase;

/** Names already stored under `prefix`. Creates the private space the first time. */
export async function stored(prefix = "") {
  const have = await call(`bucket/${BUCKET}`);
  if (!have.ok) {
    const made = await call("bucket", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: BUCKET, name: BUCKET, public: false }) });
    if (!made.ok) throw await failed("setup", made);
  }
  const names = [];
  for (;;) {
    const res = await call(`object/list/${BUCKET}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prefix, limit: 1000, offset: names.length, sortBy: { column: "name", order: "asc" } }) });
    if (!res.ok) throw await failed("list", res);
    const page = await res.json();
    names.push(...page.map((f) => f.name));
    if (page.length < 1000) return names;
  }
}

export async function store(name, body) {
  const res = await call(`object/${BUCKET}/${name}`, { method: "POST", headers: { "content-type": "application/octet-stream", "x-upsert": "true" }, body });
  if (!res.ok) throw await failed(name, res);
}

export async function fetchStored(name) {
  const res = await call(`object/${BUCKET}/${name}`);
  if (!res.ok) throw await failed(name, res);
  return Buffer.from(await res.arrayBuffer());
}
