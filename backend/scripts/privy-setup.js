/**
 * One-time Privy setup: creates this server's signing key and the two
 * swap-only policies, then writes the settings the backend needs.
 *
 *   PRIVY_APP_ID=... PRIVY_APP_SECRET=... npm run privy:setup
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

const ENV_FILE = new URL("../.env.privy", import.meta.url);
const OWNER_FILE = new URL("../privy-owner-secrets.txt", import.meta.url);

export function newKey() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  return {
    publicKey: publicKey.export({ type: "spki", format: "der" }).toString("base64"),
    privateKey: `wallet-auth:${privateKey.export({ type: "pkcs8", format: "der" }).toString("base64")}`,
  };
}

async function main() {
  if (!config.privy.appId || !config.privy.appSecret) throw new Error("Set PRIVY_APP_ID and PRIVY_APP_SECRET first (Privy dashboard, App settings).");
  for (const f of [ENV_FILE, OWNER_FILE]) {
    if (fs.existsSync(f)) throw new Error(`${f.pathname.split("/").pop()} already exists. Setup has been run; move the file away to start again.`);
  }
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
  console.log(`Done.

1. backend/.env.privy holds six settings. Add them to the backend project on Vercel, then redeploy.
2. backend/privy-owner-secrets.txt holds the owner key. Move it to your password manager and delete the file.

Both files are ignored by git. Neither key is shown here.`);
}

if (process.argv[1]?.endsWith("privy-setup.js")) {
  main().catch((err) => {
    console.error(`Setup stopped: ${err.message}`);
    process.exitCode = 1;
  });
}
