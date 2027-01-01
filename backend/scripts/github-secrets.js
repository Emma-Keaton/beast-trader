/**
 * Gives GitHub Actions what the weekly training needs, then starts it:
 *
 *   npm run github:secrets
 *
 * Nothing to paste. The values come from the signed-in Supabase tool, and GitHub is
 * reached with the sign-in this computer already uses for `git push`, so a lost
 * two-factor device does not matter. No secret is shown or written to a file, and
 * each is encrypted here with the repository's own key before it is sent.
 */
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { serverKey, step } from "./cloud.js";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const git = (args, input) => spawnSync("git", args, { cwd: REPO, input, encoding: "utf8", timeout: 30_000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" } }).stdout ?? "";

/** GitHub's sealed box: only the repository can open it. */
export async function seal(value, publicKey) {
  const sodium = createRequire(import.meta.url)("libsodium-wrappers");
  await sodium.ready;
  const key = sodium.from_base64(publicKey, sodium.base64_variants.ORIGINAL);
  return sodium.to_base64(sodium.crypto_box_seal(sodium.from_string(value), key), sodium.base64_variants.ORIGINAL);
}

async function main() {
  const name = git(["remote", "get-url", "origin"]).trim().match(/github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?$/)?.[1];
  if (!name) throw new Error("this folder is not connected to a GitHub repository");
  const token = git(["credential", "fill"], "protocol=https\nhost=github.com\n\n").match(/^password=(.+)$/m)?.[1]?.trim();
  if (!token) throw new Error("this computer has no saved GitHub sign-in");
  const github = async (path, method = "GET", body) => {
    const r = await fetch(`https://api.github.com/repos/${name}${path}`, {
      method, body: body && JSON.stringify(body), signal: AbortSignal.timeout(20_000),
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "setup-script" },
    });
    if (r.status === 401) throw new Error("GitHub no longer accepts the sign-in saved on this computer");
    if (r.status === 403 || r.status === 404) throw new Error(`the saved sign-in may push code, but GitHub does not let it do this (${r.status})`);
    if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
    return r.status === 204 || r.status === 201 ? null : r.json();
  };

  // Asked first, so nothing is fetched or changed when GitHub would refuse.
  const { key_id, key } = await github("/actions/secrets/public-key");
  step(`GitHub accepts this computer's sign-in for ${name}`);
  const server = serverKey();
  for (const [secret, value] of [["SUPABASE_URL", server.url], ["SUPABASE_SERVICE_ROLE_KEY", server.key]]) {
    await github(`/actions/secrets/${secret}`, "PUT", { key_id, encrypted_value: await seal(value, key) });
    step(`${secret} saved on GitHub`);
  }
  await github("/actions/workflows/train.yml/dispatches", "POST", { ref: "main" });
  step(`the weekly training has started. Watch it at https://github.com/${name}/actions`);
}

if (process.argv[1]?.endsWith("github-secrets.js")) {
  await main().catch((err) => {
    console.error(`\nStopped: ${err.message}`);
    process.exitCode = 1;
  });
}
