import { useCallback, useEffect, useRef, useState } from "react";
import { Link, Outlet } from "react-router-dom";
import { RefreshCw, Trash2 } from "lucide-react";
import { api, type SignalLog, type WatchlistItem } from "../lib/api";
import { useCurrency } from "../lib/CurrencyContext";
import { tradeFailed } from "../lib/format";
import { useAppState } from "../lib/state";
import { BuyModal, usePortfolio, type Buyable } from "../components/Money";
import { PageHead, Switch, Tabs } from "../components/Section";
import { useToast } from "../components/Toast";
import { Card, ChainBadge, ConfirmModal, DeltaPill, Empty, SignalChip, SkeletonRows } from "../components/ui";

export function DiscoverLayout() {
  return (
    <div className="space-y-5">
      <div className="max-w-3xl"><Tabs label="Discover" tabs={[{ to: "/discover", label: "Find coins" }, { to: "/discover/following", label: "Your coins" }, { to: "/discover/moves", label: "Big money" }]} /></div>
      <Outlet />
    </div>
  );
}

const REFRESH_COOLDOWN = 15_000; // matches the server

/** The coins this person follows, each with the AI's latest opinion. */
export default function Following() {
  const toast = useToast();
  const { fmt } = useCurrency();
  const { mode } = useAppState();
  const { account, load: reprice } = usePortfolio();
  const [buying, setBuying] = useState<Buyable | null>(null);
  const [items, setItems] = useState<WatchlistItem[] | null>(null);
  const [notes, setNotes] = useState<Record<string, SignalLog>>({});
  const [onlyMine, setOnlyMine] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState("");
  const [ask, setAsk] = useState<SignalLog | null>(null);
  const lastRefresh = useRef(0);

  const load = useCallback(async () => {
    try {
      const [w, logs] = await Promise.all([api.watchlist(), api.signals(), api.settings().then((s) => setOnlyMine(s.only_my_coins === true))]);
      const latest: Record<string, SignalLog> = {};
      for (const s of logs) latest[s.token] ??= s; // newest first
      setItems(w);
      setNotes(latest);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    void load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [load]);

  async function checkNow() {
    if (Date.now() - lastRefresh.current < REFRESH_COOLDOWN) return toast("info", "We just checked. Try again in a few seconds.");
    lastRefresh.current = Date.now();
    setRefreshing(true);
    try {
      await api.refresh();
      await load();
      toast("success", "Checked");
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setRefreshing(false);
    }
  }

  async function choose(it: WatchlistItem, on: boolean) {
    const key = `${it.chain ?? ""}:${it.symbol}`;
    setBusy(key);
    try {
      await api.pick(it, on);
      setItems((xs) => xs?.map((x) => (x === it ? { ...x, trade: on } : x)) ?? null);
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function restrict(on: boolean) {
    setBusy("only");
    try {
      await api.saveSettings({ only_my_coins: on });
      setOnlyMine(on);
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function remove(it: WatchlistItem) {
    try {
      await api.unstar(it.symbol, it.chain ?? undefined);
      setItems((xs) => xs?.filter((x) => x !== it) ?? null);
      toast("info", `Stopped following ${it.symbol}`);
    } catch (e) {
      toast("error", (e as Error).message);
    }
  }

  async function sell(s: SignalLog) {
    if (!mode) return;
    setBusy(s.id);
    try {
      const o = await api.execute({ symbol: s.token, signal: "SHORT", mode, chain: s.data_json?.token?.chain, address: s.data_json?.token?.address });
      if (tradeFailed(o) || o.note?.startsWith("could not")) toast("error", `Not sold: ${o.note ?? "please try again"}`);
      else toast("success", `${s.token} sold. See it under Trades.`);
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setBusy("");
      setAsk(null);
      void reprice();
    }
  }

  const picked = items?.filter((x) => x.trade).length ?? 0;
  return (
    <div className="animate-fade-up max-w-3xl space-y-4">
      <PageHead
        id="following"
        title="Your coins"
        intro="What Beast thinks of each one, and which ones it may trade."
        action={items?.length ? <button type="button" className="btn-secondary shrink-0 !px-4" disabled={refreshing} onClick={() => void checkNow()}><RefreshCw size={16} className={refreshing ? "animate-spin" : ""} /> Check now</button> : undefined}
      />
      {failed && <p role="alert" className="rounded-control bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">We can't reach the server right now. This page keeps trying by itself.</p>}
      {!items ? (failed ? null : <SkeletonRows n={2} h="h-20" />) : items.length === 0 ? (
        <div className="space-y-4 text-center">
          <Empty title="You haven't added any coins yet" hint="Beast already trades its own list of large coins for you. Add others here if you want them traded too." />
          <Link to="/discover" className="btn-primary">Find coins</Link>
        </div>
      ) : (
        <>
        <Card className="px-5 py-3">
          <Switch
            title="Trade only the coins I picked"
            hint={!onlyMine ? "Off. Beast also trades its own list of large coins." : picked ? `On. Beast looks at ${picked === 1 ? "1 coin" : `${picked} coins`} and leaves everything else alone.` : "On, but no coin below is switched on, so Beast buys nothing."}
            checked={onlyMine === true}
            disabled={onlyMine === null || busy === "only" || (!onlyMine && !picked)}
            onChange={(on) => void restrict(on)}
          />
        </Card>
        <ul className="space-y-3">
          {items.map((it) => {
            const log = notes[it.symbol];
            const note = log?.data_json;
            return (
              <li key={`${it.chain ?? ""}:${it.symbol}`}>
                <Card className="p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2"><span className="font-display text-lg font-bold">{it.symbol}</span>{log && <SignalChip signal={log.signal} />}<ChainBadge chain={it.chain} source={it.source} home={it.home_chain} /></p>
                      <p className="muted-caption truncate text-xs">{log ? `Checked ${new Date(log.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : "First check in a couple of minutes"}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="tnum font-mono text-lg font-semibold">{fmt(note?.market?.price_usd ?? it.price_usd)}</p>
                      <DeltaPill value={note?.market?.change_24h ?? it.change_24h} />
                    </div>
                  </div>
                  {note && <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{note.prediction?.reason ?? note.prediction?.rationale ?? note.summary}</p>}
                  <div className="mt-3 border-t border-slate-200 pt-2 dark:border-slate-800">
                    <Switch title="Let Beast trade it" hint={it.trade ? "Beast buys when a strategy sees a good moment." : "Beast only watches it."} checked={Boolean(it.trade)} disabled={busy === `${it.chain ?? ""}:${it.symbol}`} onChange={(on) => void choose(it, on)} />
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    {log?.signal === "SHORT" && account?.open.some((o) => o.symbol === it.symbol) ? (
                      <button type="button" className="btn-secondary !px-4" disabled={busy === log.id} onClick={() => setAsk(log)}>Sell yours</button>
                    ) : log?.signal === "LONG" ? (
                      <button type="button" className="btn-primary !px-4" onClick={() => setBuying({ symbol: it.symbol, chain: log.data_json?.token?.chain ?? it.chain, address: log.data_json?.token?.address, source: it.source, price_usd: note?.market?.price_usd ?? it.price_usd })}>{mode === "live" ? "Buy, real money" : "Buy now"}</button>
                    ) : <span />}
                    <button type="button" aria-label={`Stop following ${it.symbol}`} onClick={() => void remove(it)} className="grid h-10 w-10 place-items-center rounded-full text-slate-500 hover:bg-red-500/10 hover:text-bear dark:text-slate-400"><Trash2 size={16} /></button>
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
        </>
      )}
      {buying && <BuyModal token={buying} onClose={() => { setBuying(null); void reprice(); }} />}
      <ConfirmModal
        open={Boolean(ask)}
        title={`Sell your ${ask?.token} now?`}
        body={<p>{mode === "live" ? "This sells the real coins Beast bought for you, at the current price. It can't be undone." : "This sells your practice coins at the current price."}</p>}
        confirmLabel="Sell now"
        cancelLabel="Keep it"
        destructive={mode === "live"}
        busy={Boolean(busy)}
        onCancel={() => setAsk(null)}
        onConfirm={() => ask && void sell(ask)}
      />
    </div>
  );
}
