import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Radio, Rss, Sparkles, Trash2, Waves } from "lucide-react";
import { api, type AiSignal, type MoneyMovement, type SignalPrefs, type SignalSource } from "../lib/api";
import { fmtCompact, fmtUsd, shortAddr } from "../lib/format";
import { useToast } from "../components/Toast";
import { Card, ConfidenceBar, ConfirmModal, Empty, SignalChip, SkeletonRows, cx } from "../components/ui";

const KINDS = [
  { id: "", label: "Everything" },
  { id: "whale_transfer", label: "Whale transfers" },
  { id: "cex_trade", label: "Big exchange trades" },
  { id: "cex_spike", label: "Exchange spikes" },
  { id: "dex_spike", label: "DEX spikes" },
] as const;

const STATUS_WORDS: Record<AiSignal["status"], string> = {
  new: "Waiting for you",
  executing: "Placing",
  executed: "Traded",
  proposed: "Waiting for your signature",
  blocked: "Not traded",
  ignored: "Not a trade",
};

const SIDE_WORDS: Record<string, string> = {
  buy: "Buying",
  sell: "Selling",
  inflow: "To an exchange",
  outflow: "Off an exchange",
  transfer: "Between wallets",
};

const heading = "mb-3 flex items-center gap-2 text-sm font-semibold text-slate-600 dark:text-slate-300";
const caption = "text-xs text-slate-500 dark:text-slate-400";

function describe(m: MoneyMovement): string {
  const d = m.detail ?? {};
  if (m.kind === "whale_transfer") {
    const name = (label: unknown, addr: string | null) => (typeof label === "string" && label ? label : addr ? shortAddr(addr) : "unknown");
    return `${name(d.from_label, m.from_address)} → ${name(d.to_label, m.to_address)}`;
  }
  if (m.kind === "cex_trade") return typeof d.price === "number" ? `One order at $${fmtUsd(d.price)}` : "One order";
  const change = typeof d.price_change_pct === "number" ? `, price ${d.price_change_pct >= 0 ? "+" : ""}${d.price_change_pct}%` : "";
  return `${d.times_normal}× its usual five-minute volume${change}`;
}

export default function Radar() {
  const toast = useToast();
  const [signals, setSignals] = useState<AiSignal[]>([]);
  const [moves, setMoves] = useState<MoneyMovement[]>([]);
  const [sources, setSources] = useState<SignalSource[]>([]);
  const [prefs, setPrefs] = useState<SignalPrefs | null>(null);
  const [live, setLive] = useState(false);
  const [kind, setKind] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [sourceType, setSourceType] = useState<"channel" | "website">("channel");
  const [sourceValue, setSourceValue] = useState("");
  const [confirming, setConfirming] = useState<AiSignal | null>(null);

  const load = useCallback(async () => {
    try {
      const [s, m] = await Promise.all([api.aiSignals(), api.movements(kind)]);
      setSignals(s);
      setMoves(m);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [kind]);

  useEffect(() => {
    load();
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    api.signalSources().then(setSources).catch(() => {});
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
      toast("success", r.proposal ? "Ready for you to sign" : `${r.order?.mode === "live" ? "Live" : "Practice"} ${r.order?.side === "SELL" ? "sell" : "buy"} placed for ${s.symbol}`);
    });

  const addSource = (e: FormEvent) => {
    e.preventDefault();
    void act("source", async () => {
      const s = await api.addSignalSource(sourceType, sourceValue);
      setSources((p) => [s, ...p]);
      setSourceValue("");
    });
  };

  const save = (patch: Partial<SignalPrefs>) => act("prefs", async () => setPrefs(await api.saveSignalPrefs(patch)));

  return (
    <div className="animate-fade-up space-y-8">
      <header>
        <p className="eyebrow">What the market is doing</p>
        <h1 className="page-title">Radar</h1>
        <p className="muted-caption mt-1">Large trades, whale transfers, and trading signals from the sources you follow.</p>
      </header>

      {failed && <p role="alert" className="rounded-control bg-amber-500/10 px-4 py-3 text-sm text-amber-700 dark:text-amber-300">Can't reach the server. Trying again every 15 seconds.</p>}

      <section>
        <h2 className={heading}><Sparkles className="h-4 w-4 text-brand-500" /> Read a signal</h2>
        <Card className="p-4">
          <form onSubmit={readSignal}>
            <label htmlFor="signal-text" className="field-label">Paste a trading signal</label>
            <textarea id="signal-text" className="input min-h-24" maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} placeholder="Long SOL, entry 148 to 151, SL 142, TP 160" />
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <button type="submit" className="btn-primary" disabled={!text.trim() || busy === "read"}>{busy === "read" ? "Reading" : "Read signal"}</button>
              <span className={caption}>Reading a signal never places a trade.</span>
            </div>
          </form>
        </Card>
      </section>

      <section>
        <h2 className={heading}><Radio className="h-4 w-4 text-brand-500" /> Signals</h2>
        {loading ? (
          <SkeletonRows n={2} h="h-16" />
        ) : signals.length === 0 ? (
          <Empty title="No signals yet" hint="Paste one above, or follow a channel below." />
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
                      <button type="button" className="btn-primary !px-3 !py-1.5 text-xs" disabled={busy === s.id} onClick={() => (live ? setConfirming(s) : trade(s))}>
                        {live ? "Trade" : "Practice trade"}
                      </button>
                    )}
                  </span>
                </div>
                {s.kind === "trade" && (
                  <p className="tnum mt-2 font-mono text-xs text-slate-600 dark:text-slate-300">
                    Entry {s.structured.entry.length ? s.structured.entry.map(fmtUsd).join(" to ") : "at market"} · Stop {s.structured.stop_loss === null ? "none" : fmtUsd(s.structured.stop_loss)} · Targets{" "}
                    {s.structured.take_profits.length ? s.structured.take_profits.map(fmtUsd).join(", ") : "none"}
                  </p>
                )}
                {s.status_reason && <p className={cx(caption, "mt-1")}>{s.status_reason}</p>}
              </Card>
            ))}
          </div>
        )}
      </section>

      <section>
        <h2 className={heading}><Waves className="h-4 w-4 text-brand-500" /> Big movements</h2>
        <div className="mb-3 flex flex-wrap gap-2">
          {KINDS.map((k) => (
            <button key={k.id} type="button" aria-pressed={kind === k.id} onClick={() => setKind(k.id)} className={cx("rounded-full px-3 py-1.5 text-xs font-medium", kind === k.id ? "bg-brand-600 text-white" : "bg-slate-200/70 text-slate-600 dark:bg-slate-800 dark:text-slate-300")}>
              {k.label}
            </button>
          ))}
        </div>
        {loading ? (
          <SkeletonRows n={3} h="h-12" />
        ) : moves.length === 0 ? (
          <Empty title="Nothing large lately" hint="Exchange trades from $100k, transfers from $1M, and unusual volume appear here." />
        ) : (
          <Card className="divide-y divide-slate-200 dark:divide-slate-800">
            {moves.slice(0, 50).map((m) => (
              <div key={m.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-sm">
                <span className="w-16 truncate font-semibold">{m.symbol}</span>
                <span className="tnum w-20 font-mono">${fmtCompact(Number(m.amount_usd))}</span>
                <span className={cx("w-28 text-xs", m.side === "buy" ? "text-green-600 dark:text-bull" : m.side === "sell" ? "text-red-600 dark:text-bear" : "text-slate-500 dark:text-slate-400")}>{SIDE_WORDS[m.side] ?? m.side}</span>
                <span className={cx(caption, "min-w-0 flex-1 truncate")}>{describe(m)}</span>
                <time className={caption} dateTime={m.ts}>{new Date(m.ts).toLocaleTimeString()}</time>
              </div>
            ))}
          </Card>
        )}
        <p className={cx(caption, "mt-2")}>These show what already happened. They don't predict where the price goes next.</p>
      </section>

      <section>
        <h2 className={heading}><Rss className="h-4 w-4 text-brand-500" /> Sources you follow</h2>
        <Card className="p-4">
          <form onSubmit={addSource} className="flex flex-wrap gap-3">
            <select aria-label="Source type" className="input !w-auto" value={sourceType} onChange={(e) => setSourceType(e.target.value as "channel" | "website")}>
              <option value="channel">Telegram channel</option>
              <option value="website">News feed (RSS)</option>
            </select>
            <input aria-label={sourceType === "channel" ? "Channel name" : "Feed address"} className="input min-w-40 !w-auto flex-1" value={sourceValue} onChange={(e) => setSourceValue(e.target.value)} placeholder={sourceType === "channel" ? "@channelname" : "https://example.com/feed"} />
            <button type="submit" className="btn-secondary" disabled={!sourceValue.trim() || busy === "source"}>Follow</button>
          </form>
          <ul className="mt-3 divide-y divide-slate-200 dark:divide-slate-800">
            {sources.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                <span className="font-semibold">{s.source_name}</span>
                <span className={caption}>{s.settled_signals ? `${s.winning_signals} of ${s.settled_signals} calls made money` : "No results yet"}</span>
                {s.last_error && <span className="text-xs text-amber-700 dark:text-amber-300">{s.last_error}</span>}
                <span className="ml-auto flex items-center gap-3">
                  <button type="button" className="text-xs font-semibold text-brand-600 dark:text-brand-300" disabled={busy === s.id}
                    onClick={() => act(s.id, async () => { const r = await api.toggleSignalSource(s.id, !s.is_active); setSources((p) => p.map((x) => (x.id === r.id ? r : x))); })}>
                    {s.is_active ? "Pause" : "Resume"}
                  </button>
                  <button type="button" aria-label={`Stop following ${s.source_name}`} className="p-1 text-slate-400 hover:text-red-500" disabled={busy === s.id}
                    onClick={() => act(s.id, async () => { await api.removeSignalSource(s.id); setSources((p) => p.filter((x) => x.id !== s.id)); })}>
                    <Trash2 size={16} />
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      </section>

      {prefs && (
        <section>
          <h2 className={heading}>Signal settings</h2>
          <Card className="grid gap-5 p-4 sm:grid-cols-2">
            <label className="flex items-start gap-3 text-sm sm:col-span-2">
              <input type="checkbox" className="mt-1" checked={prefs.auto_trade} disabled={busy === "prefs"} onChange={(e) => save({ auto_trade: e.target.checked })} />
              <span>
                <span className="font-semibold">Trade signals automatically</span>
                <span className={cx(caption, "block")}>In live mode, a source must first show a profit over 20 finished practice trades.</span>
              </span>
            </label>
            <div>
              <label htmlFor="min-conf" className="field-label">Only trade when at least {Math.round(prefs.min_confidence * 100)}% sure</label>
              <input id="min-conf" type="range" min={0.5} max={1} step={0.05} className="w-full" value={prefs.min_confidence}
                onChange={(e) => setPrefs({ ...prefs, min_confidence: Number(e.target.value) })}
                onPointerUp={() => save({ min_confidence: prefs.min_confidence })} onKeyUp={() => save({ min_confidence: prefs.min_confidence })} />
            </div>
            <div>
              <label htmlFor="max-pos" className="field-label">Most to spend on one signal (USD)</label>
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
