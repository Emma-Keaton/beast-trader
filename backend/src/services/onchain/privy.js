/**
 * Privy: holds the Beast wallets and signs with the permission a user granted.
 * The user owns the wallet; this server is an extra signer limited by `policy.js`.
 */
import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { config } from "../../config.js";
import { CHAINS } from "./chains.js";
import { call } from "./net.js";

const API = "https://api.privy.io";

/** JSON with sorted keys (RFC 8785), so both sides hash identical bytes. */
export function canonical(v) {
  if (Array.isArray(v)) return `[${v.map((x) => canonical(x === undefined ? null : x)).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
}

const pem = (key) => crypto.createPrivateKey(`-----BEGIN PRIVATE KEY-----\n${key.replace(/^wallet-auth:/, "").trim()}\n-----END PRIVATE KEY-----`);

export function signRequest({ method, url, body, headers }, key = config.privy.authorizationKey) {
  return crypto.sign("sha256", Buffer.from(canonical({ version: 1, method, url, body, headers })), pem(key)).toString("base64");
}

export async function privy(path, { method = "GET", body, signed = false, idempotencyKey, timeoutMs = 20_000 } = {}) {
  const { appId, appSecret } = config.privy;
  const url = `${API}${path}`;
  const headers = { "privy-app-id": appId, ...(idempotencyKey ? { "privy-idempotency-key": idempotencyKey } : {}) };
  if (signed) headers["privy-authorization-signature"] = signRequest({ method, url, body, headers: { ...headers } });
  return call(url, { method, body, timeoutMs, headers: { ...headers, Authorization: `Basic ${Buffer.from(`${appId}:${appSecret}`).toString("base64")}` } });
}

let keys = { at: 0, list: [] };
async function verificationKey(kid) {
  const find = () => keys.list.find((k) => !kid || k.kid === kid);
  // Keys rotate rarely. An unknown id refreshes the list, at most once a minute.
  if (!find() && Date.now() - keys.at > 60_000) {
    keys = { at: Date.now(), list: (await call(`${API}/v1/apps/${config.privy.appId}/jwks.json`)).keys ?? [] };
  }
  const jwk = find();
  return jwk && crypto.createPublicKey({ key: jwk, format: "jwk" });
}

/** The Privy user id proven by an access token, or null. */
export async function verifyAccessToken(token) {
  const kid = jwt.decode(String(token ?? ""), { complete: true })?.header?.kid;
  const key = await verificationKey(kid);
  if (!key) return null;
  try {
    return jwt.verify(token, key, { algorithms: ["ES256"], issuer: "privy.io", audience: config.privy.appId }).sub ?? null;
  } catch {
    return null;
  }
}

/** This user's wallets that Privy created, plus the Telegram id they signed in with. */
export async function userWallets(userId) {
  const user = await privy(`/v1/users/${encodeURIComponent(userId)}`);
  const accounts = user.linked_accounts ?? [];
  const embedded = (type) =>
    accounts.find((a) => a.type === "wallet" && a.chain_type === type && a.id && a.address && ["privy", "privy-v2"].includes(a.wallet_client_type ?? a.wallet_client) && !(a.wallet_index > 0));
  const pick = (a) => (a ? { id: a.id, address: a.address } : null);
  return {
    evm: pick(embedded("ethereum")),
    solana: pick(embedded("solana")),
    telegramId: accounts.find((a) => a.type === "telegram")?.telegram_user_id ?? null,
    hasEmail: accounts.some((a) => a.type === "email"),
  };
}

/** Rules only the owner key can change, and that key is not on this server. */
export const createPolicy = async (rules) => (await privy("/v1/policies", { method: "POST", body: { ...rules, owner_id: config.privy.policyOwnerId } })).id;

/** Did the user give this server exactly their own rules on this wallet, and nothing wider? */
export async function hasPermission(walletId, policy) {
  const w = await privy(`/v1/wallets/${walletId}`);
  const mine = (w.additional_signers ?? []).filter((s) => s.signer_id === config.privy.signerId);
  return Boolean(policy) && mine.length === 1 && mine[0].override_policy_ids?.length === 1 && mine[0].override_policy_ids[0] === policy;
}

/**
 * A wallet of the app's own. The owner key, which is not on this server, can do
 * anything with it. This server may only do what `policy` allows.
 */
export async function createWallet(chainType, policy, idempotencyKey) {
  const { policyOwnerId, signerId } = config.privy;
  const w = await privy("/v1/wallets", { method: "POST", idempotencyKey, body: { chain_type: chainType, owner_id: policyOwnerId, additional_signers: [{ signer_id: signerId, override_policy_ids: [policy] }] } });
  if (!w?.id || !w?.address) throw new Error("the wallet service did not return a wallet");
  return { id: w.id, address: w.address };
}

/** @param tx `value` is an amount of the network's own coin, in hex. Trades never send any. */
export async function sendEvm(walletId, chain, { to, data, value = "0x0" }, idempotencyKey) {
  const { id, caip2 } = CHAINS[chain];
  const r = await privy(`/v1/wallets/${walletId}/rpc`, {
    method: "POST", signed: true, idempotencyKey,
    body: { method: "eth_sendTransaction", caip2, chain_type: "ethereum", params: { transaction: { to, ...(data ? { data } : {}), value, chain_id: id } } },
  });
  return r.data.hash;
}

export async function signSolana(walletId, transaction, idempotencyKey) {
  const r = await privy(`/v1/wallets/${walletId}/rpc`, {
    method: "POST", signed: true, idempotencyKey,
    body: { method: "signTransaction", chain_type: "solana", params: { transaction, encoding: "base64" } },
  });
  return r.data.signed_transaction;
}
