/** What the setup scripts share. No secret is ever printed or put on a command line. */
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";

export const PROJECT = process.env.VERCEL_BACKEND || "beast-trader-backend";
if (!/^[\w-]+$/.test(PROJECT)) throw new Error("VERCEL_BACKEND is not a project name");
const DATABASE = process.env.SUPABASE_PROJECT || "Beast Trader";
// Commands run here, so no project folder is linked or changed.
export const work = fs.mkdtempSync(path.join(os.tmpdir(), "beast-connect-"));
process.on("exit", () => {
  try {
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  } catch {
    // Windows may still hold the folder. Nothing secret is left in it.
  }
});

/** Every argument is a fixed word or checked below. Secrets go in through stdin or a private file, never the command line. */
export function run(command, input) {
  const r = spawnSync(command, { cwd: work, input: input ?? "", encoding: "utf8", shell: true, timeout: 120_000 });
  if (r.status !== 0) throw new Error(`\`${command.split(" ").slice(0, 3).join(" ")}\` failed. Are you signed in?`);
  return r.stdout;
}
export const json = (text) => JSON.parse(text.slice(text.search(/[[{]/)));
export const secret = () => crypto.randomBytes(32).toString("hex");
export const step = (text) => console.log(`- ${text}`);

/** Ask without showing what is typed or pasted. */
export function askHidden(question) {
  if (!process.stdin.isTTY) return Promise.resolve("");
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  rl._writeToOutput = () => {};
  // On a line of its own: readline clears the line it reads from.
  console.log(question);
  return new Promise((ok) => rl.question("", (a) => (rl.close(), process.stdout.write("\n"), ok(a.trim()))));
}
export function ask(question) {
  if (!process.stdin.isTTY) return Promise.resolve("");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((ok) => rl.question(question, (a) => (rl.close(), ok(a.trim()))));
}

export const setEnv = (name, value) => {
  run(`vercel env add ${name} production --sensitive --force --yes --project ${PROJECT}`, value);
  step(`${name} saved on Vercel`);
};

/** The database's address and server key, from the signed-in Supabase tool. */
export function serverKey() {
  const db = json(run("supabase projects list -o json")).find((p) => p.name === DATABASE)?.id;
  if (!/^[a-z]{20}$/.test(db ?? "")) throw new Error(`No Supabase project is called "${DATABASE}". Set SUPABASE_PROJECT to its name.`);
  const keys = json(run(`supabase projects api-keys --project-ref ${db} --reveal -o json`));
  const key = (keys.find((k) => k.name === "service_role") ?? keys.find((k) => k.type === "secret"))?.api_key;
  if (!key || /[*·•]/.test(key)) throw new Error("Supabase did not return the server key");
  return { db, url: `https://${db}.supabase.co`, key };
}

/** New settings only take effect in a new deployment. */
export function redeploy(project = json(run(`vercel api /v9/projects/${PROJECT} --raw`))) {
  const body = { name: PROJECT, project: PROJECT, target: "production", gitSource: { type: "github", repoId: project.link?.repoId, ref: project.link?.productionBranch ?? "main" } };
  run("vercel api /v13/deployments -X POST --input - --raw", JSON.stringify(body));
  step("the backend is being deployed again. It is ready in about a minute");
}
