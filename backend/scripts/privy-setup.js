/**
 * One-time Privy setup: creates this server's signing key and the two
 * swap-only policies, saves the six settings on Vercel, and deploys again.
 *
 *   npm run privy:setup
 *
 * It asks for the app id and secret from dashboard.privy.io. Needs `vercel login`.
 * If it stops halfway, run it again: it carries on with what it already made.
 *
 * Two keys are made on purpose. The server key can only sign what the policies
 * allow. The owner key is the only one that can change the policies, so it must
 * stay off the server: whoever breaks into the server still cannot widen them.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import { config } from "../src/config.js";
import { privy } from "../src/services/onchain/privy.js";
import { POLICIES } from "../src/services/onchain/policy.js";
import { ask, askHidden, redeploy, setEnv } from "./cloud.js";

const ENV_FILE = new URL("../.env.privy", import.meta.url);
const OWNER_FILE = new URL("../privy-owner-secrets.txt", import.meta.url);

export function newKey() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  return {
    publicKey: publicKey.export({ type: "spki", format: "der" }).toString("base64"),
    privateKey: `wallet-auth:${privateKey.export({ type: "pkcs8", format: "der" }).toString("base64")}`,
  };
}

async function create() {
  config.privy.appId ||= await ask("Privy app id (dashboard.privy.io, your app, App settings): ");
  config.privy.appSecret ||= await askHidden("Privy app secret (it stays hidden). Paste it and press Enter:");
  if (!config.privy.appId || !config.privy.appSecret) throw new Error("The app id and the app secret are both needed.");
  if (fs.existsSync(OWNER_FILE)) throw new Error("privy-owner-secrets.txt already exists. Move it to your password manager first, so it is not overwritten.");
  // A wrong id or secret must fail before a key is made for it.
  await privy("/v1/users?limit=1").catch((err) => {
    throw new Error(`Privy did not accept that app id and secret (${err.message})`);
  });
  const server = newKey();
  const owner = newKey();
  // Saved before anything is created, so an interrupted run cannot lose a key.
  fs.writeFileSync(OWNER_FILE, `Privy policy owner key. Keep it in a password manager, then delete this file.\nNever put it on Vercel.\n\n${owner.privateKey}\n`, { mode: 0o600 });

  const quorum = await privy("/v1/key_quorums", { method: "POST", body: { public_keys: [server.publicKey], authorization_threshold: 1, display_name: "Beast Trader server" } });
  const make = (type) => privy("/v1/policies", { method: "POST", body: { ...POLICIES[type], owner: { public_key: owner.publicKey } } });
  const evm = await make("ethereum");
  const solana = await make("solana");

  const env = {
    PRIVY_APP_ID: config.privy.appId, PRIVY_APP_SECRET: config.privy.appSecret, PRIVY_AUTHORIZATION_KEY: server.privateKey,
    PRIVY_SIGNER_ID: quorum.id, PRIVY_POLICY_EVM: evm.id, PRIVY_POLICY_SOLANA: solana.id,
  };
  fs.writeFileSync(ENV_FILE, `${Object.entries(env).map(([k, v]) => `${k}=${v}`).join("\n")}\n`, { mode: 0o600 });
}

async function main() {
  if (!fs.existsSync(ENV_FILE)) await create();
  const settings = fs.readFileSync(ENV_FILE, "utf8").split("\n").map((l) => l.match(/^(PRIVY_\w+)=(.+)$/)).filter(Boolean);
  if (settings.length !== 6) throw new Error("backend/.env.privy is incomplete. Delete it and run this again.");
  for (const [, name, value] of settings) setEnv(name, value);
  redeploy();
  console.log(`
Done. One thing is left for you:
backend/privy-owner-secrets.txt holds the owner key, the only key that can change the rules.
Move it to your password manager and delete the file. Never put it on Vercel.

backend/.env.privy is a copy of what is now on Vercel. You can delete it too.`);
}

if (process.argv[1]?.endsWith("privy-setup.js")) {
  main().catch((err) => {
    console.error(`Setup stopped: ${err.message}`);
    process.exitCode = 1;
  });
}
