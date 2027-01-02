import test, { after } from "node:test";
import assert from "node:assert/strict";
import { issueToken } from "../src/auth.js";
import { createApp } from "../src/app.js";
import { config } from "../src/config.js";
import { ask, jsonIn, listModels, problemOf, puzzle, readModel } from "../src/services/aimodel/client.js";
import { collectIdeas, ideasTested, waitingIdeas } from "../src/services/aimodel/index.js";
import { PROVIDERS, providerOf } from "../src/services/aimodel/providers.js";
import { cleanAddress, isPublicAddress, safeFetch } from "../src/services/aimodel/safefetch.js";
import { ruleId } from "../src/ml/lab/inventor.js";
import { editSettings, getSettings, loadState, saveState } from "../src/store.js";

const KEY = "sk-made-up-key-for-tests-123456";
const RULES = [
  { when: [{ is: "rose", value: 3 }, { is: "busy", value: 2 }], stop: 2, target: 3, maxBars: 12, market: false },
  { when: [{ is: "fell", value: 3 }, { is: "closes_low", value: 0.3 }], stop: 3, target: 3, maxBars: 6, market: false },
];

/** A pretend provider. Everything it was asked is kept in `seen`. */
function provider({ models = [{ id: "thinker", created: 3 }, { id: "text-embedding-1", created: 9 }, { id: "sleeper", created: 2 }], key = KEY, broken = null } = {}) {
  const p = { models, key, broken, seen: [], content: null };
  p.fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : null;
    p.seen.push({ url: String(url), headers: init.headers, body });
    const reply = (status, json) => ({ status, ok: status === 200, text: async () => JSON.stringify(json) });
    if (init.headers.Authorization !== `Bearer ${p.key}`) return reply(401, { error: { message: `Incorrect API key provided: ${init.headers.Authorization}` } });
    if (p.broken) return reply(...p.broken);
    if (!body) return reply(200, { data: p.models });
    if (!p.models.some((m) => m.id === body.model)) return reply(404, { error: { message: "model not found" } });
    const user = body.messages.at(-1).content;
    const content = p.content ?? (user.startsWith("Coin A") ? solve(user) : JSON.stringify({ rules: [...RULES, { nonsense: true }] }));
    return reply(200, { choices: [{ message: { content: body.model === "sleeper" ? '{"final_a":1,"final_b":2,"higher":"B"}' : content } }] });
  };
  return p;
}
function solve(text) {
  const [a, up, down, b, down2, up2] = text.match(/\d+/g).map(Number);
  const ends = [a * (1 + up / 100) * (1 - down / 100), b * (1 - down2 / 100) * (1 + up2 / 100)];
  return `<think>{"scratch": 1}</think>\`\`\`json\n${JSON.stringify({ final_a: ends[0], final_b: ends[1], higher: ends[0] > ends[1] ? "A" : "B" })}\n\`\`\``;
}

const server = createApp().listen(0);
const real = globalThis.fetch;
const token = config.telegram.botToken;
config.telegram.botToken = "";
/** Requests to the app itself go through; everything else goes to the pretend provider. */
let current = provider();
globalThis.fetch = (url, init) => (String(url).startsWith("http://127.0.0.1") ? real(url, init) : current.fetch(url, init));
after(() => {
  server.close();
  globalThis.fetch = real;
  config.telegram.botToken = token;
});
const user = () => `tg:${Math.floor(Math.random() * 1e12) + 1e6}`;
const call = async (who, method = "GET", path = "/ai-model", body) => {
  const r = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, { method, headers: { Authorization: `Bearer ${issueToken(who)}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  const text = await r.text();
  assert.ok(!text.includes(KEY) && !text.includes("Bearer"), "the key never comes back");
  return [r.status, JSON.parse(text)];
};

test("connect, test, choose, disconnect", async () => {
  current = provider();
  const who = user();
  const [empty, none] = await call(who);
  assert.deepEqual([empty, none.connected, none.providers.length], [200, null, PROVIDERS.length]);

  const [made, view] = await call(who, "POST", "/ai-model", { provider: "groq", key: ` ${KEY} ` });
  assert.equal(made, 201);
  assert.deepEqual(view.connected.models.map((m) => [m.id, m.state]), [["thinker", "untested"], ["sleeper", "untested"]]);
  assert.ok(!JSON.stringify((await getSettings(who)).ai_model).includes(KEY), "stored encrypted");
  assert.equal((await call(who, "GET", "/settings"))[1].ai_model, undefined);

  assert.equal((await call(who, "PUT", "/ai-model", { model: "thinker" }))[0], 409, "an untested model can't be chosen");
  assert.deepEqual((await call(who, "POST", "/ai-model/test", { model: "sleeper" }))[1], { ok: false, code: "wrong", text: "sleeper got a simple reasoning question wrong. Choose another model.", stop: false });
  assert.equal((await call(who, "PUT", "/ai-model", { model: "sleeper" }))[0], 409, "nor one that failed");
  assert.deepEqual((await call(who, "POST", "/ai-model/test", { model: "thinker" }))[1], { ok: true });
  assert.equal((await call(who, "PUT", "/ai-model", { model: "thinker" }))[1].connected.model, "thinker");
  assert.equal((await call(who, "POST", "/ai-model/test", { model: "made-up" }))[0], 404);
  assert.ok(current.seen.every((s) => !s.url.includes(KEY)), "the key never goes into an address");

  // Settings can't be used to put something in by the back door.
  await call(who, "PUT", "/settings", { ai_model: { provider: "custom", url: "https://10.0.0.1" } });
  assert.equal((await getSettings(who)).ai_model.provider, "groq");

  assert.equal((await call(who, "DELETE"))[1].connected, null);
  assert.equal((await getSettings(who)).ai_model, undefined);
});

test("a key that doesn't work is refused in plain words, and the working one stays", async () => {
  const who = user();
  current = provider();
  await call(who, "POST", "/ai-model", { provider: "groq", key: KEY });
  const [status, body] = await call(who, "POST", "/ai-model", { provider: "openai", key: "wrong" });
  assert.equal(status, 400);
  assert.match(body.error, /^OpenAI did not accept the key/);
  assert.equal((await getSettings(who)).ai_model.provider, "groq");
  for (const [bad, says] of [[{ provider: "nobody", key: KEY }, /Choose a provider/], [{ provider: "groq", key: "" }, /Paste your API key/], [{ provider: "groq", key: "two words" }, /doesn't look like/], [{ provider: "custom", url: "https://192.168.1.5/v1" }, /can't be used/]]) {
    const [s, b] = await call(who, "POST", "/ai-model", bad);
    assert.equal(s, 400);
    assert.match(b.error, says);
  }
  // Ollama's list is public, so the key is proven by asking a model.
  current = provider();
  const open = current.fetch;
  current.fetch = (url, init) => (init?.body ? open(url, init) : open(url, { ...init, headers: { ...init?.headers, Authorization: `Bearer ${KEY}` } }));
  assert.match((await call(user(), "POST", "/ai-model", { provider: "ollama", key: "wrong" }))[1].error, /^Ollama Cloud did not accept the key/);
  assert.equal((await call(user(), "POST", "/ai-model", { provider: "ollama", key: KEY }))[1].connected.models[0].state, "works");
});

test("what providers answer is understood, whichever way they say it", () => {
  for (const [status, body, code] of [
    [401, "", "bad_key"],
    [400, '[{"error":{"message":"API key not valid. Please pass a valid API key."}}]', "bad_key"],
    [400, '{"error":"Incorrect API key provided: xa***ey."}', "bad_key"],
    [400, '{"error":{"message":"API key expired. Please renew the API key."}}', "bad_key"],
    [402, "", "no_credit"],
    [429, '{"error":{"code":"insufficient_quota"}}', "no_credit"],
    [400, '{"error":{"message":"Your credit balance is too low"}}', "no_credit"],
    [429, '{"error":{"message":"Rate limit reached"}}', "busy"],
    [404, "", "model_gone"],
    [400, '{"error":{"code":"model_decommissioned","message":"The model has been decommissioned"}}', "model_gone"],
    [403, "", "no_access"],
    [503, "", "down"],
    [529, "", "down"],
    [400, '{"error":{"message":"response_format is not supported"}}', "no_json"],
  ]) assert.equal(problemOf(status, body), code, `${status} ${body}`);
});

test("only chat models that can reason and give structured answers are offered", async () => {
  assert.equal(readModel({ id: "a", supported_parameters: ["temperature"] }).reasoning, false);
  assert.equal(readModel({ id: "a", supported_parameters: ["reasoning", "structured_outputs"] }).structured, true);
  assert.equal(readModel({ id: "c", capabilities: { thinking: { supported: true }, structured_outputs: { supported: false } } }).structured, false);
  assert.equal(readModel({ id: "x", pricing: { prompt: "0", completion: "0" } }).free, true);
  assert.equal(readModel({ id: "models/gemini-x" }).id, "gemini-x");
  for (const id of ["whisper-large", "text-embedding-3", "gpt-image-1", "llama-guard-4", "veo-3", "gemini-tts"]) assert.equal(readModel({ id }).usable, false, id);
  for (const id of ["gpt-oss-120b", "deepseek-reasoner", "claude-haiku-5-5", "qwen3-coder"]) assert.equal(readModel({ id }).usable, true, id);
  const p = provider({ models: [{ id: "old", created: 1 }, { id: "new", created: 5 }, { id: "gift:free", created: 2 }] });
  assert.deepEqual((await listModels({ provider: "groq", key: KEY }, { fetchFn: p.fetch })).map((m) => m.id), ["gift:free", "new", "old"]);
});

test("a model that can't follow a schema gets easier ways to answer, and another name for the limit", async () => {
  const bodies = [];
  const fetchFn = async (_url, init) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    const reply = (status, text) => ({ status, text: async () => text });
    if (body.max_tokens) return reply(400, "Unsupported parameter: 'max_tokens'. Use 'max_completion_tokens' instead.");
    if (body.response_format) return reply(400, "response_format is not supported");
    return reply(200, JSON.stringify({ choices: [{ message: { content: 'Sure: {"ok": true}' } }] }));
  };
  const q = { system: "s", user: "u", schema: { type: "object" }, maxTokens: 10 };
  assert.deepEqual(await ask({ provider: "mistral", key: KEY, model: "m" }, q, { fetchFn }), { data: { ok: true }, mode: "plain", tokensField: "max_completion_tokens" });
  assert.equal(bodies.length, 4);
  bodies.length = 0;
  await ask({ provider: "mistral", key: KEY, model: "m", mode: "plain", tokensField: "max_completion_tokens" }, q, { fetchFn });
  assert.equal(bodies.length, 1, "what worked once is used straight away");
  assert.equal(jsonIn("no json here"), null);
  assert.equal(jsonIn("[1,2]"), null);
});

test("Claude is asked in its own way, and a refusal is not an answer", async () => {
  let sent;
  const reply = (stop_reason) => async (url, init) => {
    sent = { url, headers: init.headers, body: JSON.parse(init.body) };
    return { status: 200, text: async () => JSON.stringify({ stop_reason, content: [{ type: "thinking", thinking: "" }, { type: "text", text: '{"a":1}' }] }) };
  };
  const q = { system: "s", user: "u", schema: { type: "object" }, maxTokens: 10 };
  assert.deepEqual((await ask({ provider: "anthropic", key: KEY, model: "claude-haiku-5-5" }, q, { fetchFn: reply("end_turn") })).data, { a: 1 });
  assert.equal(sent.url, "https://api.anthropic.com/v1/messages");
  assert.equal(sent.headers["x-api-key"], KEY);
  assert.equal(sent.body.output_config.format.type, "json_schema");
  assert.ok(!("temperature" in sent.body) && !("thinking" in sent.body));
  await assert.rejects(ask({ provider: "anthropic", key: KEY, model: "m" }, q, { fetchFn: reply("refusal") }), { code: "no_json" });
});

test("the puzzle has one right answer", () => {
  for (let i = 0; i < 200; i++) {
    const { question, solved } = puzzle();
    const right = jsonIn(solve(question.user));
    assert.ok(solved(right));
    assert.ok(!solved({ ...right, higher: right.higher === "A" ? "B" : "A" }) && !solved({ ...right, final_a: right.final_a + 1 }) && !solved(null));
  }
});

test("a typed address can never reach a private network", async () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.0.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "::1", "::", "fe80::1", "fd00::1", "::ffff:127.0.0.1", "64:ff9b::7f00:1", "2002:7f00:1::", "2001:db8::1", "nonsense"]) assert.equal(isPublicAddress(ip), false, ip);
  for (const ip of ["8.8.8.8", "172.32.0.1", "2606:4700::1111"]) assert.equal(isPublicAddress(ip), true, ip);
  for (const url of ["http://example.com", "https://localhost/v1", "https://127.0.0.1/v1", "https://2130706433/v1", "https://0x7f.1/v1", "https://[::1]/v1", "https://[::ffff:7f00:1]/v1", "https://user:pass@example.com", "https://ollama", "https://db.internal/v1", "https://a.example.com/v1?x=1", "ftp://example.com", "", null]) assert.equal(cleanAddress(url), null, String(url));
  assert.equal(cleanAddress(" https://ollama.example.com "), "https://ollama.example.com/v1");
  assert.equal(cleanAddress("https://x.example.com/api/v1/chat/completions"), "https://x.example.com/api/v1");
  // A public name that points at this computer: refused while connecting, before anything is sent.
  const dns = (await import("node:dns")).default;
  const lookup = dns.lookup;
  dns.lookup = (_h, _o, done) => done(null, [{ address: "8.8.8.8", family: 4 }, { address: "127.0.0.1", family: 4 }]);
  try {
    await assert.rejects(safeFetch("https://looks-public.example.com/v1/models"), { code: "bad_address" });
  } finally {
    dns.lookup = lookup;
  }
  assert.ok(PROVIDERS.every((p) => p.id === "custom" || cleanAddress(p.url) === p.url), "our own addresses are clean too");
  assert.equal(providerOf("constructor"), undefined);
});

test("each model is asked once a week, looked at daily, and trouble is told once", async () => {
  const before = { ideas: await loadState("ai_ideas"), results: await loadState("idea_results") };
  await saveState("ai_ideas", []);
  await saveState("idea_results", [{ ...RULES[0], cautious_day_percent: -0.1 }]);
  current = provider();
  const who = user();
  await call(who, "POST", "/ai-model", { provider: "groq", key: KEY });
  await call(who, "POST", "/ai-model/test", { model: "thinker" });
  await call(who, "PUT", "/ai-model", { model: "thinker" });
  const mine = async () => (await getSettings(who)).ai_model;
  const at = (days) => collectIdeas({ now: Date.now() + days * 86_400_000 });
  const questions = () => current.seen.filter((s) => s.body?.model === "thinker").length;
  try {
    current.seen.length = 0;
    await at(0);
    assert.equal(questions(), 1);
    const q = JSON.stringify(current.seen.find((s) => s.body).body);
    assert.ok(q.includes("cautious_day_percent") && !q.includes(who) && !q.includes(who.slice(3)), "past results go along, people don't");
    assert.deepEqual((await waitingIdeas()).map(ruleId).sort(), RULES.map(ruleId).sort(), "only valid rules are kept");
    assert.deepEqual([(await mine()).ideas.count, (await mine()).problem], [2, null]);

    await at(1);
    assert.equal(questions(), 1, "the daily look asks nothing");
    await at(7);
    assert.equal(questions(), 2);
    assert.equal((await waitingIdeas()).length, 2, "the same idea is kept once");

    current.models = [{ id: "sleeper" }];
    await at(8);
    assert.equal((await mine()).problem.code, "model_gone");
    assert.equal((await mine()).problem.told, true);
    assert.match((await call(who))[1].connected.problem.text, /^thinker is no longer available at Groq/);
    const since = (await mine()).problem.at;
    await at(9);
    assert.equal((await mine()).problem.at, since);
    assert.equal((await mine()).problem.days, 2);

    current.models = [{ id: "thinker" }];
    current.broken = [503, {}];
    await at(10);
    assert.deepEqual([(await mine()).problem.code, (await mine()).problem.told], ["down", false], "a short outage is not worth a message");
    await at(11);
    await at(12);
    assert.equal((await mine()).problem.told, true);

    current.broken = null;
    current.key = "replaced";
    await at(13);
    assert.equal((await mine()).problem.code, "bad_key");
    current.key = KEY;
    await at(13.1);
    assert.equal((await mine()).problem, null, "it recovers by itself");

    await ideasTested([ruleId(RULES[0])], [{ rule: RULES[0], score: -0.002 }, { rule: RULES[1], score: -Infinity }]);
    assert.deepEqual((await waitingIdeas()).map(ruleId), [ruleId(RULES[1])]);
    assert.deepEqual(await loadState("idea_results"), [{ ...RULES[0], cautious_day_percent: -0.2 }]);
  } finally {
    await editSettings(who, ({ ai_model: _x, ...s }) => s);
    await saveState("ai_ideas", before.ideas ?? []);
    await saveState("idea_results", before.results ?? []);
  }
});
