/**
 * A person's own AI model, connected with their own key.
 *
 * It does one thing: once a week it suggests new trading rules, which then have
 * to pass the same tests as every other idea. It never sees a name, a balance
 * or a trade, and it can't place orders. One question a week, plus a free look
 * each day at whether the key and model still work, fits any free plan.
 *
 * The key is encrypted like exchange keys are, and never leaves the server
 * again except to the provider it belongs to.
 */
import { decryptSecret, editSettings, encryptSecret, everyRow, getSettings, loadState, saveState } from "../../store.js";
import { ideaQuestion, readIdeas, ruleId, validRule } from "../../ml/lab/inventor.js";
import { blockedUsers } from "../access.js";
import { alertModel } from "../tradealerts.js";
import { ModelError, PROBLEMS, ask, checkKey, listModels, problemText, testModel } from "./client.js";
import { PROVIDERS, providerOf } from "./providers.js";
import { cleanAddress } from "./safefetch.js";

const DAY = 86_400_000;
const WEEK = 6.5 * DAY; // a little less, so the day of the week stays the same
const MAX_LISTED = 80;
const MAX_IDEAS = 300;

const connOf = (ai, deviceId) => {
  const key = ai.key ? decryptSecret(ai.key, deviceId) : "";
  if (key === null) throw new ModelError("bad_key", "unreadable"); // encrypted with a secret this server no longer has
  return { provider: ai.provider, url: ai.url, key, model: ai.model };
};
const known = (err) => {
  if (!(err instanceof ModelError)) throw err;
  return err.code;
};

/** What the app may show. The key stays out by construction: every field is named. */
export function view(ai) {
  const providers = PROVIDERS.map(({ id, name, keys, free }) => ({ id, name, keys, free: free ?? null }));
  if (!ai) return { providers, connected: null };
  const problem = ai.problem && { code: ai.problem.code, at: ai.problem.at, text: problemText(ai.problem.code, ai.provider, ai.model), retries: !PROBLEMS[ai.problem.code].lasting };
  return {
    providers,
    connected: {
      provider: ai.provider, name: providerOf(ai.provider)?.name ?? ai.provider, url: ai.url ?? null, model: ai.model ?? null, problem: problem ?? null,
      checked_at: ai.checked_at ?? null, ideas: ai.ideas ?? null,
      models: (ai.models ?? []).map((m) => ({ id: m.id, free: m.free, state: ai.tested?.[m.id]?.ok ? "works" : ai.tested?.[m.id] ? "failed" : "untested" })),
    },
  };
}
export const current = async (deviceId) => view((await getSettings(deviceId))?.ai_model);

const bad = (error, status = 400) => Object.assign(new Error(error), { status, expose: true });

/** Test the key, and only then fetch the models it may use. Nothing is saved, or replaced, unless the key works. */
export async function connect(deviceId, { provider, key = "", url } = {}, opts = {}) {
  const p = providerOf(provider);
  if (!p) throw bad("Choose a provider from the list.");
  const secret = String(key).trim();
  if (secret.length > 500 || /\s/.test(secret) || !/^[\x21-\x7e]*$/.test(secret)) throw bad("That doesn't look like an API key. Copy it again, without spaces.");
  if (!secret && provider !== "custom") throw bad("Paste your API key first.");
  const address = provider === "custom" ? cleanAddress(url) : null;
  if (provider === "custom" && !address) throw bad(problemText("bad_address", provider));
  const conn = { provider, url: address, key: secret };
  const tested = {};
  let models;
  try {
    const proven = await checkKey(conn, opts);
    models = (await listModels(conn, opts)).slice(0, MAX_LISTED);
    if (!models.length) throw new ModelError("no_models");
    // The list proves nothing here, so a model has to answer before the key counts as good.
    if (!proven) {
      for (const m of models.slice(0, 3)) {
        const r = await tryModel({ ...conn, model: m.id }, opts);
        tested[m.id] = r;
        if (r.ok) break;
        if (r.code !== "model_gone") {
          if (["bad_key", "no_credit", "busy", "down"].includes(r.code)) throw new ModelError(r.code);
          break; // it let us in; this model is just not good enough
        }
      }
    }
  } catch (err) {
    throw bad(problemText(known(err), provider));
  }
  const ai = { provider, url: address, key: secret ? encryptSecret(secret, deviceId) : null, model: null, tested, models: models.map(({ id, free }) => ({ id, free })), connected_at: new Date().toISOString() };
  return view((await editSettings(deviceId, (s) => ({ ...s, ai_model: ai }))).ai_model);
}

async function tryModel(conn, opts) {
  try {
    return { ok: true, ...(await testModel(conn, opts)) };
  } catch (err) {
    return { ok: false, code: known(err) };
  }
}

/** One model, one small question: does it answer, reason, and keep to the form? */
export async function test(deviceId, model, opts = {}) {
  const ai = (await getSettings(deviceId))?.ai_model;
  if (!ai) throw bad("Connect a provider first.", 409);
  if (!ai.models.some((m) => m.id === model)) throw bad("That model is not in your list.", 404);
  let r;
  try {
    r = await tryModel({ ...connOf(ai, deviceId), model }, opts);
  } catch (err) {
    r = { ok: false, code: known(err) };
  }
  const at = new Date().toISOString();
  await editSettings(deviceId, (s) => {
    if (s.ai_model?.connected_at !== ai.connected_at) return null; // another key was connected meanwhile
    const next = { ...s.ai_model };
    // A full allowance or a broken line says nothing about the model.
    if (r.ok || ["model_gone", "no_json", "wrong", "no_access"].includes(r.code)) next.tested = { ...next.tested, [model]: r };
    if (next.model === model) Object.assign(next, { checked_at: at, problem: r.ok ? null : { code: r.code, at } });
    return { ...s, ai_model: next };
  });
  return r.ok ? { ok: true } : { ok: false, code: r.code, text: problemText(r.code, ai.provider, model), stop: !["model_gone", "no_json", "wrong", "no_access"].includes(r.code) };
}

/** Only a model that passed its test can be chosen. */
export async function choose(deviceId, model) {
  const saved = await editSettings(deviceId, (s) => {
    if (!s.ai_model?.tested?.[model]?.ok) return null;
    return { ...s, ai_model: { ...s.ai_model, model, problem: null, checked_at: new Date().toISOString() } };
  });
  if (saved?.ai_model?.model !== model) throw bad("Test this model first.", 409);
  return view(saved.ai_model);
}

export async function disconnect(deviceId) {
  const saved = await editSettings(deviceId, ({ ai_model: _gone, ...s }) => s);
  return view(saved.ai_model);
}

/* ── the daily look, and the weekly question ──────────────────────────────── */

const IDEAS = "ai_ideas";
const RESULTS = "idea_results";

/** Rules waiting for the weekly training. */
export const waitingIdeas = async () => ((await loadState(IDEAS)) ?? []).map(validRule).filter(Boolean);
/** What the training found out: `seen` are the ids it looked at, `scores` how the new ones did. */
export async function ideasTested(seen, scores) {
  const done = new Set(seen);
  await saveState(IDEAS, (await waitingIdeas()).filter((r) => !done.has(ruleId(r))));
  const best = scores.filter((s) => Number.isFinite(s.score)).sort((a, b) => b.score - a.score).slice(0, 20);
  if (best.length) await saveState(RESULTS, best.map(({ rule, score }) => ({ ...rule, cautious_day_percent: Number((score * 100).toFixed(3)) })));
}

/** Free: is the model still offered to this key? */
async function stillThere(conn, opts) {
  await checkKey(conn, opts);
  const models = await listModels(conn, opts);
  if (!models.some((m) => m.id === conn.model)) throw new ModelError("model_gone");
}

/** One person's model. Returns the rules it suggested, `[]` when it was not its day. */
async function visit(deviceId, ai, past, now, opts) {
  const due = !(now - Date.parse(ai.ideas?.at ?? 0) < WEEK);
  let rules = [];
  let code = null;
  let learned = {};
  try {
    const conn = { ...connOf(ai, deviceId), ...(ai.tested?.[ai.model] ?? {}) };
    if (due) {
      const r = await ask(conn, ideaQuestion(past), { timeoutMs: 120_000, ...opts });
      rules = readIdeas(r.data);
      if (!rules.length) throw new ModelError("no_json");
      learned = { ideas: { at: new Date(now).toISOString(), count: rules.length, total: (ai.ideas?.total ?? 0) + rules.length } };
    } else await stillThere(conn, opts);
  } catch (err) {
    code = known(err);
  }
  const at = new Date(now).toISOString();
  const days = code && ai.problem?.code === code ? (ai.problem.days ?? 1) + 1 : 1;
  // Something that may pass by itself is worth a message only when it does not.
  const tell = Boolean(code) && !(ai.problem?.code === code && ai.problem.told) && (PROBLEMS[code].lasting || days >= 3);
  let mine = false;
  await editSettings(deviceId, (s) => {
    mine = s.ai_model?.connected_at === ai.connected_at && s.ai_model.model === ai.model;
    if (!mine) return null;
    const problem = code ? { code, at: ai.problem?.code === code ? ai.problem.at : at, days, told: tell || Boolean(ai.problem?.code === code && ai.problem.told) } : null;
    return { ...s, ai_model: { ...s.ai_model, ...learned, checked_at: at, problem } };
  });
  if (mine && tell) await alertModel(deviceId, problemText(code, ai.provider, ai.model));
  return { rules, code };
}

/** Once a day, for everybody who connected a model. */
export async function collectIdeas({ now = Date.now(), budgetMs = 230_000, width = 5, ...opts } = {}) {
  const blocked = await blockedUsers();
  const queue = (await everyRow("device_settings")).filter((r) => r.settings?.ai_model?.model && !Object.hasOwn(blocked, r.device_id));
  // Whoever waited longest first, so a full day never leaves out the same people twice.
  queue.sort((a, b) => Date.parse(a.settings.ai_model.checked_at ?? 0) - Date.parse(b.settings.ai_model.checked_at ?? 0));
  const out = { models: queue.length, asked: 0, rules: 0, problems: {} };
  const past = (await loadState(RESULTS)) ?? [];
  const fresh = [];
  const deadline = Date.now() + budgetMs - 120_000;
  await Promise.all(Array.from({ length: width }, async () => {
    while (queue.length && Date.now() < deadline) {
      const { device_id, settings } = queue.shift();
      try {
        const r = await visit(device_id, settings.ai_model, past, now, opts);
        if (r.rules.length) out.asked++;
        if (r.code) out.problems[r.code] = (out.problems[r.code] ?? 0) + 1;
        fresh.push(...r.rules);
      } catch (err) {
        console.warn("[ai model] one person's model was skipped:", err.message);
      }
    }
  }));
  if (fresh.length) {
    const all = new Map([...(await waitingIdeas()), ...fresh].map((r) => [ruleId(r), r]));
    out.rules = fresh.length;
    await saveState(IDEAS, [...all.values()].slice(-MAX_IDEAS));
  }
  return out;
}
