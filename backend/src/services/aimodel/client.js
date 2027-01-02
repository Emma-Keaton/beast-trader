/**
 * Talks to any provider in `providers.js`: lists models, asks one question that
 * must be answered as JSON, and says in plain words what went wrong.
 *
 * Error bodies are only ever looked at, never stored, logged or passed on:
 * several providers repeat part of the key in them.
 */
import { providerOf } from "./providers.js";
import { safeFetch } from "./safefetch.js";

/** What can go wrong. `lasting` problems don't go away by themselves, so the user hears at once. */
export const PROBLEMS = {
  bad_key: { lasting: true, say: (p) => `${p} did not accept the key. It may be mistyped, expired or deleted. Make a new key and connect again.` },
  no_access: { lasting: true, say: (p, m) => `${p} accepts the key but does not allow it to use ${m ?? "its models"}. Check what the key is allowed to do, or choose another model.` },
  no_credit: { lasting: true, say: (p) => `Your ${p} account has no credit left. Add credit there, or connect a provider with a free plan.` },
  model_gone: { lasting: true, say: (p, m) => `${m ?? "This model"} is no longer available at ${p}. Choose another model.` },
  no_json: { lasting: true, say: (p, m) => `${m ?? "This model"} could not give an answer in the form Beast needs. Choose another model.` },
  wrong: { lasting: true, say: (p, m) => `${m ?? "This model"} got a simple reasoning question wrong. Choose another model.` },
  busy: { lasting: false, say: (p) => `The allowance at ${p} is used up for now, or it is getting too many requests. Try again later.` },
  down: { lasting: false, say: (p) => `${p} did not answer. It may be out of service for a while. Try again later.` },
  bad_address: { lasting: true, say: () => "That address can't be used. It must start with https:// and be reachable from the internet." },
  no_models: { lasting: true, say: (p) => `${p} accepts the key but offers no suitable model for it.` },
};
export const problemText = (code, provider, model) => PROBLEMS[code].say(providerOf(provider)?.id === "custom" ? "Your server" : (providerOf(provider)?.name ?? "The provider"), model);

export class ModelError extends Error {
  constructor(code, detail = "") {
    super(`${code}${detail ? `: ${detail}` : ""}`);
    this.code = code;
  }
}

/** Providers disagree on status codes: a wrong key is 401, 400 or 403 depending on whom you ask. */
export function problemOf(status, body = "") {
  const text = String(body).slice(0, 4000).toLowerCase();
  if (status === 401 || /(invalid|incorrect|valid|wrong|expired|revoked)[^.]{0,30}api.?key|api.?key[^.]{0,40}(invalid|incorrect|expired|revoked|not valid|not found)/.test(text)) return "bad_key";
  if (status === 402 || /insufficient[_ ](quota|balance|credit|funds)|credit balance|out of credits|payment required/.test(text)) return "no_credit";
  if (status === 429) return "busy";
  if (status === 404 || status === 410 || /model[^.]{0,80}(not found|not exist|decommission|deprecat|retired|no longer|unavailable|not available|not supported)|model_not_found|unknown model|invalid model/.test(text)) return "model_gone";
  if (status === 403) return "no_access";
  if (status === 408 || status >= 500) return "down";
  return "no_json"; // it understood us, but not this kind of question
}

const baseOf = (conn) => (conn.provider === "custom" ? conn.url : providerOf(conn.provider).url);
const headersOf = (conn) => {
  const auth = conn.provider === "anthropic" ? { "x-api-key": conn.key, "anthropic-version": "2023-06-01" } : conn.key ? { Authorization: `Bearer ${conn.key}` } : {};
  return { "Content-Type": "application/json", ...auth };
};

/** `{ status, body }`, or a ModelError when nobody answered. */
async function call(conn, url, { body, timeoutMs = 20_000, fetchFn } = {}) {
  const send = fetchFn ?? (conn.provider === "custom" ? safeFetch : fetch);
  try {
    const res = await send(url, { method: body ? "POST" : "GET", headers: headersOf(conn), redirect: "error", ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(timeoutMs) });
    return { status: res.status, body: await res.text() };
  } catch (err) {
    throw new ModelError(err.code === "bad_address" ? "bad_address" : "down", err.name);
  }
}
const parse = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/* ── which models ─────────────────────────────────────────────────────────── */

/** Models for other work: pictures, sound, search vectors, safety filters. */
const OTHER_WORK = /embed|whisper|\btts\b|-tts|speech|audio|voice|image|imagen|dall-?e|sora|veo|video|lyria|moderation|guard|safety|rerank|\bocr\b|-ocr|transcri|transl|realtime|-live|computer-use|robotics|deep-research|starcoder|\bbge\b|\be5\b|clip|flux|diffusion|reward|parse|-pii|-base$/i;

/** Providers describe their models differently. `null` means they don't say. */
export function readModel(m) {
  const id = String(m?.id ?? m?.name ?? "").replace(/^models\//, "");
  const params = Array.isArray(m.supported_parameters) ? m.supported_parameters : null;
  const caps = m.capabilities;
  const words = [...(Array.isArray(caps) ? caps : []), ...(Array.isArray(m.tags) ? m.tags : [])].map(String);
  const says = (...names) => (words.length ? names.some((n) => words.includes(n)) : null);
  const leaf = (x) => (typeof x === "boolean" ? x : typeof x?.supported === "boolean" ? x.supported : null);
  const flags = caps && !Array.isArray(caps) ? caps : {};
  const live = Array.isArray(m.providers) ? m.providers.filter((p) => p.status === "live") : null;
  const out = m.architecture?.output_modalities;
  const price = m.pricing && [m.pricing.prompt ?? m.pricing.input, m.pricing.completion ?? m.pricing.output].map(Number);
  return {
    id,
    reasoning: params ? params.some((p) => /reasoning/.test(p)) : (leaf(flags.thinking ?? flags.reasoning) ?? (m.reasoning && typeof m.reasoning === "object" ? true : null) ?? (says("reasoning", "thinking") || null)),
    structured: params ? params.some((p) => /structured_outputs|response_format/.test(p)) : (leaf(flags.structured_outputs) ?? (live?.length && live.some((p) => "supports_structured_output" in p) ? live.some((p) => p.supports_structured_output) : null)),
    free: id.endsWith(":free") || Boolean(price && price[0] === 0 && price[1] === 0),
    made: Number(m.created) || Date.parse(m.created_at) / 1000 || 0,
    usable: Boolean(id) && !OTHER_WORK.test(id) && (!out || out.includes("text")) && !(live && !live.length) && flags.completion_chat !== false
      && (!m.type || /^(chat|language|text|model)$/i.test(m.type)) && !(m.expiration_date && Date.parse(m.expiration_date) < Date.now()),
  };
}

/** Models worth testing, the most promising first. Anything a provider says can't reason or can't give structured answers is left out. */
export async function listModels(conn, { fetchFn } = {}) {
  const res = await call(conn, `${baseOf(conn)}/models${conn.provider === "anthropic" ? "?limit=1000" : ""}`, { fetchFn });
  if (res.status !== 200) {
    const code = problemOf(res.status, res.body);
    // Without a model in the question, "not found" is about the address.
    throw new ModelError(["model_gone", "no_json"].includes(code) ? (conn.provider === "custom" ? "bad_address" : "down") : code, String(res.status));
  }
  const json = parse(res.body);
  const list = Array.isArray(json) ? json : (json?.data ?? json?.models);
  if (!Array.isArray(list)) throw new ModelError(conn.provider === "custom" ? "bad_address" : "down", "no list");
  const sure = (m) => (m.reasoning ? 1 : 0) + (m.structured ? 1 : 0);
  return list.map(readModel).filter((m) => m.usable && m.reasoning !== false && m.structured !== false)
    .sort((a, b) => Number(b.free) - Number(a.free) || sure(b) - sure(a) || b.made - a.made || b.id.localeCompare(a.id, "en", { numeric: true }));
}

/** Is the key itself good? Costs nothing. Null when this provider offers no way to tell without asking a model. */
export async function checkKey(conn, { fetchFn } = {}) {
  const p = providerOf(conn.provider);
  if (p.openList) return null;
  if (p.checkKey) {
    const res = await call(conn, p.checkKey, { fetchFn });
    if (res.status !== 200) throw new ModelError(problemOf(res.status, res.body) === "down" ? "down" : "bad_key", String(res.status));
  }
  return true; // elsewhere the list of models is only given to a valid key
}

/* ── asking ───────────────────────────────────────────────────────────────── */

/** Strictest first. Some providers only promise "some JSON", and some only what the question asks for. */
const MODES = ["schema", "object", "plain"];

function requestFor(conn, { system, user, schema, maxTokens }, mode, tokensField) {
  const asked = `${user}\n\nReply with only one JSON object that follows this JSON schema, and nothing else:\n${JSON.stringify(schema)}`;
  if (conn.provider === "anthropic") {
    return { url: `${baseOf(conn)}/messages`, body: { model: conn.model, max_tokens: maxTokens, system, messages: [{ role: "user", content: mode === "schema" ? user : asked }], ...(mode === "schema" ? { output_config: { format: { type: "json_schema", schema } } } : {}) } };
  }
  const format = mode === "schema" ? { type: "json_schema", json_schema: { name: "answer", strict: true, schema } } : mode === "object" ? { type: "json_object" } : null;
  return {
    url: `${baseOf(conn)}/chat/completions`,
    // The schema is written out as well: some providers accept the setting and then ignore it.
    body: { model: conn.model, [tokensField]: maxTokens, messages: [{ role: "system", content: system }, { role: "user", content: asked }], ...(format ? { response_format: format } : {}) },
  };
}

function answerOf(conn, json) {
  if (conn.provider === "anthropic") {
    if (json?.stop_reason !== "end_turn") return "";
    return (json.content ?? []).filter((b) => b.type === "text").map((b) => b.text).join("");
  }
  const content = json?.choices?.[0]?.message?.content;
  return Array.isArray(content) ? content.map((c) => c?.text ?? "").join("") : String(content ?? "");
}

/** The JSON object in an answer. Some models think out loud first, or wrap it in a code block. */
export function jsonIn(text) {
  const clean = String(text).replace(/<think>[\s\S]*?<\/think>/g, "");
  const got = parse(clean.slice(clean.indexOf("{"), clean.lastIndexOf("}") + 1));
  return got && typeof got === "object" && !Array.isArray(got) ? got : null;
}

/**
 * One question, answered as JSON.
 * @param conn     `{ provider, url, key, model, mode, tokensField }`. `mode` is how this model answered before
 * @param question `{ system, user, schema, maxTokens }`
 * @returns `{ data, mode, tokensField }`
 */
export async function ask(conn, question, { fetchFn, timeoutMs = 60_000 } = {}) {
  let tokensField = conn.tokensField ?? providerOf(conn.provider).tokensField ?? "max_tokens";
  let swapped = false;
  let last = "no_json";
  // One clock for all tries, or a slow model could outlast the server's own time limit.
  const until = Date.now() + timeoutMs;
  for (let i = Math.max(0, MODES.indexOf(conn.mode)); i < MODES.length; i++) {
    const left = until - Date.now();
    if (left < 1000) break;
    const { url, body } = requestFor(conn, question, MODES[i], tokensField);
    const res = await call(conn, url, { body, timeoutMs: left, fetchFn });
    if (res.status === 200) {
      const data = jsonIn(answerOf(conn, parse(res.body)));
      if (data) return { data, mode: MODES[i], tokensField };
      last = "no_json";
      continue;
    }
    if (!swapped && res.status === 400 && /max_(completion_)?tokens/.test(res.body)) {
      tokensField = tokensField === "max_tokens" ? "max_completion_tokens" : "max_tokens";
      swapped = true;
      i--;
      continue;
    }
    last = problemOf(res.status, res.body);
    if (last !== "no_json") throw new ModelError(last, String(res.status));
  }
  throw new ModelError(last);
}

/* ── is this model good enough? ───────────────────────────────────────────── */

/** A small sum in several steps, new every time. It can't be answered without reasoning, and the answer can be checked. */
export function puzzle(rand = Math.random) {
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const [a, b] = [pick([40, 80, 120, 200]), pick([50, 90, 110, 160])];
  const [up, down, down2, up2] = [pick([25, 50]), pick([20, 40]), pick([10, 30]), pick([20, 50])];
  const ends = [a * (1 + up / 100) * (1 - down / 100), b * (1 - down2 / 100) * (1 + up2 / 100)];
  if (Math.abs(ends[0] - ends[1]) < 1) return puzzle(rand);
  return {
    question: {
      system: "You are a careful analyst.",
      user: `Coin A costs $${a}. It rises ${up}%, and then falls ${down}%. Coin B costs $${b}. It falls ${down2}%, and then rises ${up2}%. Work out both final prices, and which coin costs more at the end.`,
      schema: { type: "object", properties: { final_a: { type: "number" }, final_b: { type: "number" }, higher: { type: "string", enum: ["A", "B"] } }, required: ["final_a", "final_b", "higher"], additionalProperties: false },
      maxTokens: 4000,
    },
    solved: (d) => Math.abs(Number(d?.final_a) - ends[0]) < 0.05 && Math.abs(Number(d?.final_b) - ends[1]) < 0.05 && d?.higher === (ends[0] > ends[1] ? "A" : "B"),
  };
}

/** Does it work, reason, and answer in the required form? Throws a ModelError when it does not. */
export async function testModel(conn, opts) {
  const { question, solved } = puzzle();
  const r = await ask(conn, question, { timeoutMs: 45_000, ...opts });
  if (!solved(r.data)) throw new ModelError("wrong");
  return { mode: r.mode, tokensField: r.tokensField };
}
