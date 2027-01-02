/** Small JSON client and chain reads for the trading wallet. */
import crypto from "node:crypto";
import { config } from "../../config.js";
import { CHAINS } from "./chains.js";

/**
 * `sent` says whether the other side may have acted on the request. A timeout or
 * a 5xx on a trade must never be read as "nothing happened".
 */
export class CallError extends Error {
  constructor(message, { status = 0, sent = true, body = null } = {}) {
    super(message);
    Object.assign(this, { status, sent, body });
  }
}

export async function call(url, { method = "GET", body, headers = {}, timeoutMs = 10_000 } = {}) {
  const host = new URL(url).host;
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}), ...headers },
      ...(body ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new CallError(`${host} did not answer (${err.name})`);
  }
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    const why = json?.error?.message ?? json?.error ?? json?.message ?? "";
    throw new CallError(`${host} answered ${res.status}${why ? `: ${typeof why === "string" ? why : JSON.stringify(why)}` : ""}`.slice(0, 300), {
      status: res.status, sent: res.status >= 500, body: json,
    });
  }
  return json;
}

export async function rpc(chain, method, params) {
  let last;
  for (const url of [config.rpc[chain], ...CHAINS[chain].rpc].filter(Boolean)) {
    try {
      const j = await call(url, { method: "POST", body: { jsonrpc: "2.0", id: 1, method, params }, timeoutMs: 6000 });
      if (j?.error) throw new Error(j.error.message);
      return j?.result ?? null;
    } catch (err) {
      last = err;
    }
  }
  throw new Error(`${CHAINS[chain].label} could not be read: ${last?.message}`);
}

const word = (hex) => hex.replace(/^0x/, "").toLowerCase().padStart(64, "0");
const evmRead = async (chain, to, data) => {
  const r = await rpc(chain, "eth_call", [{ to, data }, "latest"]);
  if (!r || r === "0x") throw new Error("not a token contract");
  return BigInt(r);
};

export const allowance = (chain, token, owner, spender) => evmRead(chain, token, `0xdd62ed3e${word(owner)}${word(spender)}`);
export const transferFromData = (from, to, raw) => `0x23b872dd${word(from)}${word(to)}${word(raw.toString(16))}`;
export const approveData = (spender, raw) => `0x095ea7b3${word(spender)}${word(raw.toString(16))}`;

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export const base58Bytes = (address) => {
  let n = 0n;
  for (const c of address) n = n * 58n + BigInt(B58.indexOf(c));
  return Buffer.from(n.toString(16).padStart(64, "0"), "hex");
};
const toAddress = (bytes) => {
  let n = BigInt(`0x${bytes.toString("hex")}`);
  let s = "";
  for (; n > 0n; n /= 58n) s = B58[Number(n % 58n)] + s;
  return "1".repeat(bytes.findIndex(Boolean)) + s;
};

const P = 2n ** 255n - 19n;
const mod = (n) => ((n % P) + P) % P;
const power = (base, exponent) => {
  let out = 1n;
  for (let b = mod(base), e = exponent; e > 0n; e >>= 1n, b = mod(b * b)) if (e & 1n) out = mod(out * b);
  return out;
};
const D = mod(-121665n * power(121666n, P - 2n));
/** Could these bytes be a public key? An address owned by a program never can. */
function onCurve(bytes) {
  const y = BigInt(`0x${Buffer.from(bytes).reverse().toString("hex")}`) & (2n ** 255n - 1n);
  const x2 = mod((y * y - 1n) * power(D * y * y + 1n, P - 2n));
  return x2 === 0n || power(x2, (P - 1n) / 2n) === 1n;
}

const TOKEN_PROGRAMS = ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"];
const ACCOUNT_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
const toBytes = base58Bytes;
/** Where a Solana wallet keeps one token. Worked out here, because free services refuse to search for it. */
export function tokenAccount(owner, mint, program = TOKEN_PROGRAMS[0]) {
  for (let bump = 255; bump >= 0; bump--) {
    const hash = crypto.createHash("sha256")
      .update(Buffer.concat([toBytes(owner), toBytes(program), toBytes(mint), Buffer.from([bump]), toBytes(ACCOUNT_PROGRAM), Buffer.from("ProgramDerivedAddress")]))
      .digest();
    if (!onCurve(hash)) return toAddress(hash);
  }
  throw new Error("no token account address");
}

export async function tokenBalance(chain, token, owner) {
  if (CHAINS[chain].kind === "evm") return evmRead(chain, token, `0x70a08231${word(owner)}`);
  const r = await rpc(chain, "getMultipleAccounts", [TOKEN_PROGRAMS.map((p) => tokenAccount(owner, token, p)), { encoding: "jsonParsed", commitment: "confirmed" }]);
  if (!Array.isArray(r?.value)) throw new Error("the balance could not be read");
  return r.value.reduce((t, a) => t + BigInt(a?.data?.parsed?.info?.tokenAmount?.amount ?? 0), 0n);
}

export async function nativeBalance(chain, owner) {
  if (CHAINS[chain].kind === "evm") return BigInt(await rpc(chain, "eth_getBalance", [owner, "latest"]));
  return BigInt((await rpc(chain, "getBalance", [owner, { commitment: "confirmed" }]))?.value ?? 0);
}

export async function tokenDecimals(chain, token) {
  const d = CHAINS[chain].kind === "evm" ? Number(await evmRead(chain, token, "0x313ce567")) : (await rpc(chain, "getTokenSupply", [token]))?.value?.decimals;
  if (!Number.isInteger(d) || d < 0 || d > 36) throw new Error("the token's decimals could not be read");
  return d;
}

const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

/**
 * What a transaction did for `owner`, read from the chain itself.
 * @returns null while unconfirmed, else `{ ok, received(token), spent(token) }`
 */
export async function txResult(chain, hash, owner) {
  if (CHAINS[chain].kind === "evm") {
    const r = await rpc(chain, "eth_getTransactionReceipt", [hash]);
    if (!r) return null;
    const total = (token, side) =>
      (r.logs ?? [])
        .filter((l) => l.address.toLowerCase() === token.toLowerCase() && l.topics[0] === TRANSFER && l.topics.length === 3 && l.topics[side].slice(-40).toLowerCase() === owner.slice(2).toLowerCase())
        .reduce((t, l) => t + BigInt(l.data), 0n);
    const net = (token) => total(token, 2) - total(token, 1);
    return { ok: r.status === "0x1", received: net, spent: (t) => -net(t) };
  }
  const r = await rpc(chain, "getTransaction", [hash, { encoding: "jsonParsed", commitment: "confirmed", maxSupportedTransactionVersion: 0 }]);
  if (!r) return null;
  const sum = (rows, token) => (rows ?? []).filter((b) => b.owner === owner && b.mint === token).reduce((t, b) => t + BigInt(b.uiTokenAmount.amount), 0n);
  const net = (token) => sum(r.meta?.postTokenBalances, token) - sum(r.meta?.preTokenBalances, token);
  return { ok: r.meta?.err === null, received: net, spent: (t) => -net(t) };
}

export async function waitForTx(chain, hash, owner, { timeoutMs = 45_000, everyMs = 1500 } = {}) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const r = await txResult(chain, hash, owner).catch(() => null);
    if (r || Date.now() >= end) return r;
    await new Promise((done) => setTimeout(done, everyMs));
  }
}
