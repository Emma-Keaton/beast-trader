import { useEffect, useRef, useState, type FormEvent } from "react";
import { CheckCircle2, ExternalLink, TriangleAlert } from "lucide-react";
import { api, type AiModelView } from "../../lib/api";
import { PageHead } from "../../components/Section";
import { Help } from "../../components/Guide";
import { useToast } from "../../components/Toast";
import { Card, ConfirmModal, SkeletonRows } from "../../components/ui";

/** Each test is one small question on the person's own plan, so only a few run at a time. */
const AT_ONCE = 5;
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "long" });

/** The person's own AI model: provider, key, and one model that passed the test. */
export default function AiModel() {
  const toast = useToast();
  const [view, setView] = useState<AiModelView | null>(null);
  const [error, setError] = useState("");
  const [provider, setProvider] = useState("gemini");
  const [url, setUrl] = useState("");
  // The typed key stays here only until it is sent, and is never shown again.
  const [key, setKey] = useState("");
  const [changing, setChanging] = useState(false);
  const [busy, setBusy] = useState("");
  const [testing, setTesting] = useState("");
  const [find, setFind] = useState("");
  const [removing, setRemoving] = useState(false);
  const left = useRef(false);

  useEffect(() => {
    left.current = false;
    api.aiModel().then(setView).catch((e: Error) => setError(e.message));
    return () => { left.current = true; };
  }, []);

  const ai = view?.connected;
  const p = view?.providers.find((x) => x.id === provider);
  const works = ai?.models.filter((m) => m.state === "works") ?? [];
  const untested = ai?.models.filter((m) => m.state === "untested") ?? [];
  const found = find.trim() ? untested.filter((m) => m.id.toLowerCase().includes(find.trim().toLowerCase())).slice(0, 8) : [];

  async function run(name: string, fn: () => Promise<void>) {
    setBusy(name);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
      setTesting("");
    }
  }

  async function test(ids: string[]) {
    for (const id of ids) {
      if (left.current) return;
      setTesting(id);
      const r = await api.testAiModel(id);
      // Trouble with the model in use is shown on its own card.
      if (!r.ok && id !== ai?.model && (r.stop || ids.length === 1)) setError(r.text);
      if (!r.ok && r.stop) break;
    }
    if (!left.current) setView(await api.aiModel());
  }

  const connect = (e: FormEvent) => {
    e.preventDefault();
    void run("connect", async () => {
      const next = await api.connectAiModel({ provider, key: key.trim(), ...(provider === "custom" ? { url: url.trim() } : {}) });
      setKey("");
      setChanging(false);
      setView(next);
      toast("success", "The key works. Now testing models.");
      await test((next.connected?.models ?? []).filter((m) => m.state === "untested").slice(0, AT_ONCE).map((m) => m.id));
    });
  };

  const form = view && (
    <Card className="p-4">
      <form className="space-y-4" onSubmit={connect}>
        <div>
          <label htmlFor="ai-provider" className="field-label">Provider</label>
          <select id="ai-provider" className="input" value={provider} disabled={Boolean(busy)} onChange={(e) => { setProvider(e.target.value); setError(""); }}>
            {view.providers.map((x) => <option key={x.id} value={x.id}>{x.name}{x.free ? ` (${x.free.toLowerCase()})` : ""}</option>)}
          </select>
          {p?.keys && <a href={p.keys} target="_blank" rel="noreferrer" className="mt-1 inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-brand-700 dark:text-brand-300">Get a key from {p.name} <ExternalLink size={14} /></a>}
        </div>
        {provider === "custom" && (
          <div>
            <label htmlFor="ai-url" className="field-label">Address</label>
            <input id="ai-url" type="url" inputMode="url" autoComplete="off" spellCheck={false} placeholder="https://ollama.example.com/v1" className="input" value={url} onChange={(e) => setUrl(e.target.value)} />
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">It must be reachable from the internet and work like OpenAI's API, as Ollama does. Ollama on your own computer can't be reached without such an address.</p>
          </div>
        )}
        <div>
          <label htmlFor="ai-key" className="field-label">API key{provider === "custom" ? ", if your server needs one" : ""}</label>
          <input id="ai-key" type="password" autoComplete="off" spellCheck={false} className="input" value={key} onChange={(e) => setKey(e.target.value)} />
        </div>
        <div className="flex gap-2">
          <button type="submit" className="btn-primary" disabled={Boolean(busy) || (provider === "custom" ? !url.trim() : !key.trim())}>{busy === "connect" && !testing ? "Testing the key" : "Test and connect"}</button>
          {changing && <button type="button" className="btn-secondary" disabled={Boolean(busy)} onClick={() => { setChanging(false); setKey(""); setError(""); }}>Cancel</button>}
        </div>
      </form>
    </Card>
  );

  return (
    <div className="animate-fade-up max-w-3xl space-y-5">
      <PageHead id="ai-model" back={{ to: "/account", label: "Account" }} title="AI model" intro="Connect an AI of your own, free or paid. Once a week it suggests new strategies, which must pass Beast's tests before they are used." />
      <Help topic="aikey" label="How to get a key, step by step" />
      {error && <p role="alert" className="rounded-control bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">{error}</p>}
      {!view && !error && <SkeletonRows n={3} h="h-16" />}

      {ai && !changing && (
        <>
          <Card className="space-y-3 p-4">
            <div className="flex items-start gap-3">
              {ai.problem ? <TriangleAlert size={20} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" /> : ai.model ? <CheckCircle2 size={20} className="mt-0.5 shrink-0 text-green-700 dark:text-green-400" /> : null}
              <div className="min-w-0">
                <p className="font-semibold">{ai.name}</p>
                <p className="break-words text-sm text-slate-600 dark:text-slate-300">{ai.model ? ai.model : "Choose a model below to finish."}</p>
                {ai.url && <p className="break-all text-xs text-slate-500 dark:text-slate-400">{ai.url}</p>}
              </div>
            </div>
            {ai.problem && <p role="alert" className="rounded-control bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">{ai.problem.text}{ai.problem.retries ? " Beast also checks again every day." : ""}</p>}
            {ai.model && !ai.problem && <p className="text-sm">{ai.ideas ? `It has suggested ${ai.ideas.total} ${ai.ideas.total === 1 ? "strategy" : "strategies"} so far, the last on ${day(ai.ideas.at)}.` : "It works. It gets its first question within a day."}</p>}
            <div className="flex flex-wrap gap-2">
              {ai.model && <button type="button" className="btn-secondary !px-4" disabled={Boolean(busy)} onClick={() => void run("check", async () => { await test([ai.model!]); })}>{busy === "check" ? "Checking" : "Check again"}</button>}
              <button type="button" className="btn-secondary !px-4" disabled={Boolean(busy)} onClick={() => { setProvider(ai.provider); setUrl(ai.url ?? ""); setChanging(true); setError(""); }}>Change key or provider</button>
              <button type="button" className="btn-secondary !px-4" disabled={Boolean(busy)} onClick={() => setRemoving(true)}>Disconnect</button>
            </div>
          </Card>

          <section>
            <h2 className="font-display text-lg font-bold">Models you can use</h2>
            <p className="muted-caption mb-2">Each of these answered a reasoning question correctly, in the form Beast needs.</p>
            <p role="status" className="text-sm font-semibold empty:hidden">{testing && `Testing ${testing}`}</p>
            {works.length > 0 && (
              <Card className="mt-2 divide-y divide-slate-200 dark:divide-slate-800">
                {works.map((m) => (
                  <label key={m.id} className="flex min-h-12 cursor-pointer items-center gap-3 px-4 py-2 text-sm">
                    <input type="radio" name="ai-model" className="h-5 w-5 shrink-0 accent-brand-600" checked={ai.model === m.id} disabled={Boolean(busy)} onChange={() => void run("choose", async () => { setView(await api.chooseAiModel(m.id)); toast("success", "Saved"); })} />
                    <span className="min-w-0 flex-1 break-words font-semibold">{m.id}</span>
                    {m.free && <span className="chip shrink-0 bg-green-500/10 text-green-700 dark:text-green-400">Free</span>}
                  </label>
                ))}
              </Card>
            )}
            {!works.length && !testing && <p className="mt-2 text-sm">None yet.</p>}
            {untested.length > 0 && (
              <div className="mt-3 space-y-3">
                <button type="button" className="btn-secondary" disabled={Boolean(busy)} onClick={() => void run("more", () => test(untested.slice(0, AT_ONCE).map((m) => m.id)))}>Test {Math.min(AT_ONCE, untested.length)} more</button>
                <div>
                  <label htmlFor="ai-find" className="field-label">Or look for one by name</label>
                  <input id="ai-find" type="search" autoComplete="off" spellCheck={false} className="input" value={find} onChange={(e) => setFind(e.target.value)} />
                </div>
                {find.trim() && !found.length && <p className="text-sm">No untested model has that name.</p>}
                {found.map((m) => (
                  <div key={m.id} className="flex min-h-11 items-center justify-between gap-3 text-sm">
                    <span className="min-w-0 break-words">{m.id}</span>
                    <button type="button" className="btn-secondary shrink-0 !px-4" aria-label={`Test ${m.id}`} disabled={Boolean(busy)} onClick={() => void run("one", () => test([m.id]))}>Test</button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}
      {(view && !ai || changing) && form}
      <p className="muted-caption text-xs">Your key is encrypted before it is stored and never shown again. Each test is one small question on your plan. After that it is one question a week. Your AI never sees your name, money or trades.</p>

      <ConfirmModal
        open={removing}
        title={`Disconnect ${ai?.name}?`}
        body={<p>Beast forgets the key and stops asking this AI for ideas. Trading goes on as usual.</p>}
        confirmLabel="Disconnect"
        cancelLabel="Keep it"
        busy={busy === "remove"}
        onCancel={() => setRemoving(false)}
        onConfirm={() => void run("remove", async () => { setView(await api.disconnectAiModel()); setRemoving(false); toast("info", "Disconnected"); })}
      />
    </div>
  );
}
