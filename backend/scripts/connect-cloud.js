/**
 * Gives the live backend its secrets, without ever showing one:
 *
 *   npm run cloud:connect
 *
 * Needs `supabase login` and `vercel login` first. It
 *   1. copies the Supabase address and server key to Vercel,
 *   2. makes JWT_SECRET (only if there is none: a new one breaks saved exchange keys) and CRON_SECRET,
 *   3. connects a Telegram bot, if you paste its token,
 *   4. starts the scheduler in the database, and
 *   5. deploys the backend again so it all takes effect.
 * Safe to run again.
 */
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const PROJECT = process.env.VERCEL_BACKEND || "beast-trader-backend";
const DATABASE = process.env.SUPABASE_PROJECT || "Beast Trader";
const REPO = fileURLToPath(new URL("../..", import.meta.url));
const CRON_SQL = path.join(REPO, "supabase", "cron.sql");
// Commands run here, so no project folder is linked or changed.
const work = fs.mkdtempSync(path.join(os.tmpdir(), "beast-connect-"));
process.on("exit", () => {
  try {
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  } catch {
    // Windows may still hold the folder. Nothing secret is left in it.
  }
});

/** Every argument is a fixed word or checked below. Secrets go in through stdin or a private file, never the command line. */
function run(command, input) {
  const r = spawnSync(command, { cwd: work, input: input ?? "", encoding: "utf8", shell: true, timeout: 120_000 });
  if (r.status !== 0) throw new Error(`\`${command.split(" ").slice(0, 3).join(" ")}\` failed. Are you signed in?`);
  return r.stdout;
}
const json = (text) => JSON.parse(text.slice(text.search(/[[{]/)));
const secret = () => crypto.randomBytes(32).toString("hex");
const step = (text) => console.log(`- ${text}`);

/** Ask without showing what is typed or pasted. */
function askHidden(question) {
  if (!process.stdin.isTTY) return Promise.resolve("");
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  rl._writeToOutput = () => {};
  // On a line of its own: readline clears the line it reads from.
  console.log(question);
  return new Promise((ok) => rl.question("", (a) => (rl.close(), process.stdout.write("\n"), ok(a.trim()))));
}
function ask(question) {
  if (!process.stdin.isTTY) return Promise.resolve("");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((ok) => rl.question(question, (a) => (rl.close(), ok(a.trim()))));
}

const setEnv = (name, value) => {
  run(`vercel env add ${name} production --sensitive --force --yes --project ${PROJECT}`, value);
  step(`${name} saved on Vercel`);
};

async function main() {
  if (!/^[\w-]+$/.test(PROJECT)) throw new Error("VERCEL_BACKEND is not a project name");
  const db = json(run("supabase projects list -o json")).find((p) => p.name === DATABASE);
  if (!db || !/^[a-z]{20}$/.test(db.id)) throw new Error(`No Supabase project is called "${DATABASE}". Set SUPABASE_PROJECT to its name.`);
  const project = json(run(`vercel api /v9/projects/${PROJECT} --raw`));
  const have = new Set((project.env ?? []).map((e) => e.key));

  const keys = json(run(`supabase projects api-keys --project-ref ${db.id} --reveal -o json`));
  const key = (keys.find((k) => k.name === "service_role") ?? keys.find((k) => k.type === "secret"))?.api_key;
  if (!key || /[*·•]/.test(key)) throw new Error("Supabase did not return the server key");
  setEnv("SUPABASE_URL", `https://${db.id}.supabase.co`);
  setEnv("SUPABASE_SERVICE_ROLE_KEY", key);
  if (have.has("JWT_SECRET")) step("JWT_SECRET is already there, so it was left alone");
  else setEnv("JWT_SECRET", secret());
  const cron = secret();
  setEnv("CRON_SECRET", cron);

  const token = await askHidden("\nTelegram bot token from @BotFather (it stays hidden; press Enter to skip). Paste it and press Enter:");
  if (token) {
    if (!/^\d{6,12}:[\w-]{30,}$/.test(token)) throw new Error("That does not look like a bot token. Everything before it was saved; run this again.");
    const me = await fetch(`https://api.telegram.org/bot${token}/getMe`).then((r) => r.json()).catch(() => null);
    if (!me?.ok) throw new Error("Telegram does not accept that token. Everything before it was saved; run this again.");
    setEnv("BOT_TOKEN", token);
    setEnv("TELEGRAM_WEBHOOK_SECRET", secret());
    step(`the bot is @${me.result.username}`);
    const admin = await ask("Your own Telegram user id, a number (@userinfobot tells you; press Enter to skip): ");
    if (/^\d{4,15}$/.test(admin)) setEnv("ADMIN_CHAT_IDS", admin);
  }

  const address = `https://${PROJECT}.vercel.app`;
  const file = path.join(work, "values.sql");
  const upsert = (name, value) => `select case when exists (select 1 from vault.secrets where name = '${name}')
    then (select vault.update_secret(id, '${value}')::text from vault.secrets where name = '${name}')
    else vault.create_secret('${value}', '${name}')::text end is not null as saved;`;
  run(`supabase link --project-ref ${db.id}`);
  for (const [name, value] of [["beast_backend_url", address], ["beast_cron_secret", cron]]) {
    try {
      fs.writeFileSync(file, upsert(name, value), { mode: 0o600 });
      run(`supabase db query --linked -f "${file}"`);
    } finally {
      fs.rmSync(file, { force: true, maxRetries: 5, retryDelay: 300 });
    }
  }
  run(`supabase db query --linked -f "${CRON_SQL}"`);
  step("the scheduler is running in the database");

  const body = { name: PROJECT, project: PROJECT, target: "production", gitSource: { type: "github", repoId: project.link?.repoId, ref: project.link?.productionBranch ?? "main" } };
  run("vercel api /v13/deployments -X POST --input - --raw", JSON.stringify(body));
  step("the backend is being deployed again. It is ready in about a minute");
}

await main().catch((err) => {
  console.error(`\nStopped: ${err.message}`);
  process.exitCode = 1;
});
