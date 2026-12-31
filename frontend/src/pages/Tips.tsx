import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ListChecks, Pencil, Radio, Send, Sparkles, Trash2 } from "lucide-react";
import { api, type AiSignal, type SignalPrefs, type SignalSource, type SourcePast } from "../lib/api";
import { useCurrency } from "../lib/CurrencyContext";
import { PageHead, Switch } from "../components/Section";
import { useToast } from "../components/Toast";
import { Card, ConfidenceBar, ConfirmModal, Empty, SignalChip, SkeletonRows, cx } from "../components/ui";

const STATUS_WORDS: Record<AiSignal["status"], string> = {
  new: "Waiting for you",
  executing: "Placing",
  executed: "Traded",
  proposed: "Waiting for you to confirm",
  blocked: "Not traded",
  ignored: "Not a trade",
};

const heading = "mb-3 flex items-center gap-2 text-sm font-semibold text-slate-600 dark:text-slate-300";
const caption = "text-xs text-slate-500 dark:text-slate-400";

const VERDICT: Record<SourcePast["verdict"], string> = { good: "passed", unproven: "not proven", loses: "lost money" };
const TONE: Record<SourcePast["verdict"], string> = { good: "text-green-600 dark:text-bull", unproven: "text-slate-500 dark:text-slate-400", loses: "text-red-600 dark:text-bear" };

function pastLine(p: SourcePast) {
  if (!p.calls || p.average === null) return "No calls we could check";
  if (p.enough === false) return `${p.calls} ${p.calls === 1 ? "call" : "calls"} we could check, too few to say more`;
  const won = p.won === null ? "" : `, ${Math.round(p.won * 100)}% won`;
  return `${p.calls} calls${won}, ${p.average < 0 ? "-" : "+"}${Math.abs(p.average * 100).toFixed(2)}% on average`;
}

/** One followed source: its record, and the user's own rules for it. */
function SourceRow({ source: s, busy, onSave, onRemove }: { source: SignalSource; busy: boolean; onSave: (patch: Parameters<typeof api.editSignalSource>[1]) => Promise<void>; onRemove: () => void }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(s.source_name);
  const [ref, setRef] = useState(s.source_ref);
  const [auto, setAuto] = useState(s.auto_trade === null || s.auto_trade === undefined ? "" : String(s.auto_trade));
  const [most, setMost] = useState(s.max_position_usd ? String(s.max_position_usd) : "");

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    await onSave({
      source_name: name,
      ...(ref !== s.source_ref ? { value: ref } : {}),
      auto_trade: auto === "" ? null : auto === "true",
      max_position_usd: most === "" ? null : Number(most),
    });
    setEditing(false);
  };

  return (
    <li className="py-3 text-sm">
      <div className="flex flex-wrap items-center gap-x-3">
        <div className="min-w-0">
          <p className="font-semibold">{s.source_name}{!s.is_active && <span className="font-normal text-slate-500 dark:text-slate-400"> paused</span>}</p>
          <p className={caption}>{s.settled_signals ? `${s.winning_signals} of ${s.settled_signals} of your trades made money` : "No trades of yours yet"}</p>
          {s.past && s.past.calls > 0 && <p className={caption}>Past year: {pastLine(s.past)}</p>}
          {s.last_error && <p className="text-xs text-amber-700 dark:text-amber-300">{s.last_error}</p>}
        </div>
        <span className="ml-auto flex items-center gap-1">
          <button type="button" className="min-h-10 px-2 text-sm font-semibold text-brand-700 dark:text-brand-300" disabled={busy} onClick={() => void onSave({ is_active: !s.is_active })}>
            {s.is_active ? "Pause" : "Resume"}
          </button>
          <button type="button" aria-label={`Change ${s.source_name}`} aria-expanded={editing} className="grid h-10 w-10 place-items-center text-slate-500 hover:text-brand-600 dark:text-slate-400" onClick={() => setEditing(!editing)}>
            <Pencil size={16} />
          </button>
          <button type="button" aria-label={`Stop following ${s.source_name}`} className="grid h-10 w-10 place-items-center text-slate-500 hover:text-red-500 dark:text-slate-400" disabled={busy} onClick={onRemove}>
            <Trash2 size={16} />
          </button>
        </span>
      </div>
      {editing && (
        <form onSubmit={submit} className="mt-3 grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor={`name-${s.id}`} className="field-label">Name</label>
            <input id={`name-${s.id}`} className="input" maxLength={60} required value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          {s.source_type !== "group" && (
            <div>
              <label htmlFor={`ref-${s.id}`} className="field-label">Channel</label>
              <input id={`ref-${s.id}`} className="input" required value={ref} onChange={(e) => setRef(e.target.value)} />
            </div>
          )}
          <div>
            <label htmlFor={`auto-${s.id}`} className="field-label">Trade its tips automatically</label>
            <select id={`auto-${s.id}`} className="input" value={auto} onChange={(e) => setAuto(e.target.value)}>
              <option value="">Same as my rules below</option>
              <option value="true">Yes</option>
              <option value="false">No, only show them</option>
            </select>
          </div>
          <div>
            <label htmlFor={`most-${s.id}`} className="field-label">Most to spend on one tip (US dollars)</label>
            <input id={`most-${s.id}`} type="number" min={5} className="input" placeholder="Same as my rules below" value={most} onChange={(e) => setMost(e.target.value)} />
          </div>
          <div className="flex gap-3 sm:col-span-2">
            <button type="submit" className="btn-primary" disabled={busy}>Save</button>
            <button type="button" className="btn-secondary" onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </form>
      )}
    </li>
  );
}

/** Messages from other people, read by the AI and turned into trades. */
export default function Tips() {
  const toast = useToast();
  const [signals, setSignals] = useState<AiSignal[]>([]);
  const { fmt } = useCurrency();
  const [sources, setSources] = useState<SignalSource[]>([]);
  const [known, setKnown] = useState<SourcePast[]>([]);
  const [showAll, setShowAll] = useState(false);
  const [prefs, setPrefs] = useState<SignalPrefs | null>(null);
  const [live, setLive] = useState(false);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [sourceValue, setSourceValue] = useState("");
  const [confirming, setConfirming] = useState<AiSignal | null>(null);

  const load = useCallback(async () => {
    try {
      setSignals(await api.aiSignals());
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    api.signalSources().then(setSources).catch(() => {});
    api.sourceCatalogue().then(setKnown).catch(() => {});
    api.signalPrefs().then(setPrefs).catch(() => {});
    api.capabilities().then((c) => setLive(!c.isPaper)).catch(() => {});
  }, []);

  /** Run one action with its button disabled, and show the server's reason if it fails. */
  async function act(key: string, fn: () => Promise<void>) {
    setBusy(key);
    try {
      await fn();
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const readSignal = (e: FormEvent) => {
    e.preventDefault();
    void act("read", async () => {
      const s = await api.readSignal(text);
      setText("");
      toast(s.status === "new" ? "success" : "info", s.status === "new" ? `Read as: ${s.side} ${s.symbol}` : (s.status_reason ?? "No trade found in that message"));
      await load();
    });
  };

  const trade = (s: AiSignal) =>
    act(s.id, async () => {
      setConfirming(null);
      const r = await api.executeAiSignal(s.id).finally(load);
      toast("success", r.proposal ? "Waiting for you to confirm, under To confirm" : `${r.order?.mode === "live" ? "Live" : "Practice"} ${r.order?.side === "SELL" ? "sell" : "buy"} placed for ${s.symbol}`);
    });

  const addSource = (e: FormEvent) => {
    e.preventDefault();
    void act("source", async () => {
      const s = await api.addSignalSource(sourceValue);
      setSources((p) => [s, ...p]);
      setSourceValue("");
    });
  };

  const save = (patch: Partial<SignalPrefs>) => act("prefs", async () => setPrefs(await api.saveSignalPrefs(patch)));

  return (
    <div className="animate-fade-up space-y-7">
      <PageHead id="tips" title="Tips" intro="Beast reads tips from Telegram channels and messages you paste, and keeps score of who is right." />

      {failed && <p role="alert" className="rounded-control bg-amber-500/10 px-4 py-3 text-sm text-amber-700 dark:text-amber-300">Can't reach the server. Trying again every 15 seconds.</p>}

      <section>
        <h2 className={heading}><Sparkles className="h-4 w-4 text-brand-500" /> Read a tip</h2>
        <Card className="p-4">
          <form onSubmit={readSignal}>
            <label htmlFor="signal-text" className="field-label">Paste a message</label>
            <textarea id="signal-text" className="input min-h-24" maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} placeholder="Long SOL, entry 148 to 151, SL 142, TP 160" />
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <button type="submit" className="btn-primary" disabled={!text.trim() || busy === "read"}>{busy === "read" ? "Reading" : "Read it"}</button>
              <span className={caption}>Reading never places a trade.</span>
            </div>
          </form>
        </Card>
      </section>

      <section>
        <h2 className={heading}><Radio className="h-4 w-4 text-brand-500" /> Latest tips</h2>
        {loading ? (
          <SkeletonRows n={2} h="h-16" />
        ) : signals.length === 0 ? (
          <Empty title="No tips yet" hint="Paste one above, or follow a channel below." />
        ) : (
          <div className="space-y-2">
            {signals.slice(0, 30).map((s) => (
              <Card key={s.id} className="p-4">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-display font-bold">{s.symbol ?? "No coin"}</span>
                  {s.side && <SignalChip signal={s.side.toUpperCase()} />}
                  {s.side && <ConfidenceBar value={Number(s.confidence)} />}
                  <span className={caption}>{STATUS_WORDS[s.status]}</span>
                  <span className="ml-auto flex items-center gap-3">
                    <time className={caption} dateTime={s.created_at}>{new Date(s.created_at).toLocaleString()}</time>
                    {s.status === "new" && (
                      <button type="button" className="btn-primary !px-4 !py-2 text-xs" disabled={busy === s.id} onClick={() => (live ? setConfirming(s) : trade(s))}>
                        {live ? "Trade" : "Practice trade"}
                      </button>
                    )}
                  </span>
                </div>
                {s.kind === "trade" && (
                  <p className="tnum mt-2 font-mono text-xs text-slate-600 dark:text-slate-300">
                    Price {s.structured.entry.length ? s.structured.entry.map(fmt).join(" to ") : "now"} · Stop loss {s.structured.stop_loss === null ? "none" : fmt(s.structured.stop_loss)} · Target{" "}
                    {s.structured.take_profits.length ? s.structured.take_profits.map(fmt).join(", ") : "none"}
                  </p>
                )}
                {s.structured.opinion?.against && <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">Careful: {s.structured.opinion.against}.</p>}
                {s.structured.opinion?.lines.map((line) => <p key={line} className={cx(caption, "mt-1")}>{line}</p>)}
                {s.status_reason && <p className={cx(caption, "mt-1")}>{s.status_reason}</p>}
              </Card>
            ))}
          </div>
        )}
      </section>

      <section>
        <h2 className={heading}><Send className="h-4 w-4 text-brand-500" /> Channels you follow</h2>
        <Card className="p-4">
          <form onSubmit={addSource} className="flex flex-wrap gap-3">
            <input aria-label="Public Telegram channel" className="input min-w-40 !w-auto flex-1" value={sourceValue} onChange={(e) => setSourceValue(e.target.value)} placeholder="@channelname" />
            <button type="submit" className="btn-secondary" disabled={!sourceValue.trim() || busy === "source"}>{busy === "source" ? "Checking" : "Follow"}</button>
          </form>
          <p className={cx(caption, "mt-2")}>Any public Telegram channel works. Groups and private channels can't be read.</p>
          <ul className="mt-3 divide-y divide-slate-200 dark:divide-slate-800">
            {sources.map((s) => (
              <SourceRow key={s.id} source={s} busy={busy === s.id}
                onSave={(patch) => act(s.id, async () => { const r = await api.editSignalSource(s.id, patch); setSources((p) => p.map((x) => (x.id === r.id ? { ...r, past: r.source_ref === x.source_ref ? x.past : null } : x))); })}
                onRemove={() => act(s.id, async () => { await api.removeSignalSource(s.id); setSources((p) => p.filter((x) => x.id !== s.id)); })} />
            ))}
          </ul>
        </Card>
      </section>

      {known.length > 0 && (
        <section>
          <h2 className={heading}><ListChecks className="h-4 w-4 text-brand-500" /> Channels we checked</h2>
          <p className={cx(caption, "mb-3")}>
            We replayed a year of each channel's calls at real prices, after costs. {known.some((k) => k.verdict === "good") ? "The ones that passed come first." : "None has made steady money so far, so none was added for you."} We check again every week.
          </p>
          <Card className="divide-y divide-slate-200 dark:divide-slate-800">
            {(showAll ? known : known.slice(0, 6)).map((k) => {
              const following = sources.some((s) => s.source_type === k.type && s.source_ref === k.ref);
              return (
                <div key={`${k.type}:${k.ref}`} className="flex items-center gap-3 px-4 py-3 text-sm">
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{k.name} <span className={cx("font-normal", TONE[k.enough === false ? "unproven" : k.verdict])}>{k.enough === false ? "not proven" : VERDICT[k.verdict]}</span></p>
                    <p className={caption}>{pastLine(k)}</p>
                  </div>
                  <button type="button" className="btn-secondary ml-auto shrink-0 !px-4 !py-2 text-xs" disabled={following || busy === k.ref}
                    onClick={() => act(k.ref, async () => { const s = await api.addSignalSource(k.ref); setSources((p) => [{ ...s, past: k }, ...p]); })}>
                    {following ? "Following" : "Follow"}
                  </button>
                </div>
              );
            })}
          </Card>
          {known.length > 6 && <button type="button" className="mt-2 min-h-10 text-sm font-semibold text-brand-700 dark:text-brand-300" onClick={() => setShowAll(!showAll)}>{showAll ? "Show fewer" : `Show all ${known.length}`}</button>}
        </section>
      )}

      {prefs && (
        <section>
          <h2 className={heading}>Rules for tips</h2>
          <Card className="grid gap-5 p-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Switch title="Trade tips automatically" checked={prefs.auto_trade} disabled={busy === "prefs"} onChange={(on) => void save({ auto_trade: on })}
                hint="With real money, a source must first show a profit over 20 finished practice trades." />
            </div>
            <div>
              <label htmlFor="min-conf" className="field-label">Only trade when at least {Math.round(prefs.min_confidence * 100)}% sure</label>
              <input id="min-conf" type="range" min={0.5} max={1} step={0.05} className="w-full" value={prefs.min_confidence}
                onChange={(e) => setPrefs({ ...prefs, min_confidence: Number(e.target.value) })}
                onPointerUp={() => save({ min_confidence: prefs.min_confidence })} onKeyUp={() => save({ min_confidence: prefs.min_confidence })} />
            </div>
            <div>
              <label htmlFor="max-pos" className="field-label">Most to spend on one tip (US dollars)</label>
              <input id="max-pos" type="number" min={5} className="input" value={prefs.max_position_usd}
                onChange={(e) => setPrefs({ ...prefs, max_position_usd: Number(e.target.value) })}
                onBlur={() => save({ max_position_usd: prefs.max_position_usd })} />
            </div>
          </Card>
        </section>
      )}

      <ConfirmModal
        open={confirming !== null}
        title="Trade with real money?"
        body={`This sends a live order to ${confirming?.side ?? ""} ${confirming?.symbol ?? ""}, up to $${prefs?.max_position_usd ?? ""}. It can't be undone.`}
        confirmLabel="Place live order"
        destructive
        busy={busy === confirming?.id}
        onConfirm={() => confirming && trade(confirming)}
        onCancel={() => setConfirming(null)}
      />
    </div>
  );
}
