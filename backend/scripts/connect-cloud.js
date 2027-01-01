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
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PROJECT, ask, askHidden, json, redeploy, run, secret, serverKey, setEnv, step, work } from "./cloud.js";

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const CRON_SQL = path.join(REPO, "supabase", "cron.sql");
async function main() {
  const { db, url, key } = serverKey();
  const project = json(run(`vercel api /v9/projects/${PROJECT} --raw`));
  const have = new Set((project.env ?? []).map((e) => e.key));

  setEnv("SUPABASE_URL", url);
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
  run(`supabase link --project-ref ${db}`);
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

  redeploy(project);
}

await main().catch((err) => {
  console.error(`\nStopped: ${err.message}`);
  process.exitCode = 1;
});
