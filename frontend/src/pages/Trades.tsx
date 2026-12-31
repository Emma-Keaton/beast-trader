import { useCallback, useEffect, useState } from "react";
import { Outlet } from "react-router-dom";
import { api, type Order } from "../lib/api";
import { useAppState } from "../lib/state";
import { useCurrency } from "../lib/CurrencyContext";
import { fmtSigned, isOpen, tradeFailed } from "../lib/format";
import { useToast } from "../components/Toast";
import { MoneyTag, pnlTone, usePortfolio } from "../components/Money";
import { TradeRow } from "../components/TradeRow";
import { PageHead, Tabs } from "../components/Section";
import { Card, ConfirmModal, Empty, SkeletonRows } from "../components/ui";

export function TradesLayout() {
  const { pending } = useAppState();
  return (
    <div className="max-w-3xl space-y-5">
      <Tabs label="Trades" tabs={[{ to: "/trades", label: "To confirm", badge: pending }, { to: "/trades/open", label: "Open" }, { to: "/trades/finished", label: "Finished" }]} />
      <Outlet />
    </div>
  );
}

function useTrades() {
  const [trades, setTrades] = useState<Order[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => api.trades().then((t) => { setTrades(t); setFailed(false); }).catch(() => setFailed(true)), []);
  useEffect(() => {
    void load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [load]);
  return { trades, failed, load };
}

const Failed = () => <p role="alert" className="rounded-control bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">We can't load your trades right now. This page keeps trying by itself.</p>;

export function OpenTrades() {
  const toast = useToast();
  const { trades, failed, load } = useTrades();
  const { mode } = useAppState();
  const { amount } = useCurrency();
  const { account, load: reprice } = usePortfolio();
  const [ask, setAsk] = useState<Order | null>(null);
  const [busy, setBusy] = useState(false);
  const open = (trades ?? []).filter(isOpen);

  async function sell() {
    if (!ask) return;
    setBusy(true);
    try {
      const r = await api.closeTrade(ask.id);
      if (r.status === "settled") toast("success", `${ask.symbol} sold`);
      else toast("info", r.note ?? "Sent. Waiting for it to be confirmed.");
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setBusy(false);
      setAsk(null);
      void load();
      void reprice();
    }
  }

  return (
    <div className="animate-fade-up space-y-4">
      <PageHead id="trades" title="Open trades" intro="Coins you hold now. Beast sells each one at its stop loss, its target, or when its time is up." />
      {failed && <Failed />}
      {!trades ? (failed ? null : <SkeletonRows n={3} h="h-16" />) : open.length === 0 ? (
        <Empty title="No open trades" hint="Beast buys when a strategy sees a good moment. You can also buy a coin yourself from Discover." />
      ) : (
        // The money in use comes first. The other kind can still have trades left to finish.
        [mode === "live", mode !== "live"].map((live) => ({ live, rows: open.filter((o) => (o.mode === "live") === live) })).filter((g) => g.rows.length).map(({ live, rows }) => (
        <Card key={String(live)} className={live ? "divide-y divide-slate-200 !border-red-600/70 dark:divide-slate-800" : "divide-y divide-slate-200 dark:divide-slate-800"}>
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm font-semibold">
            <MoneyTag live={live} />
            {account && (account.mode === "live") === live && account.open.length > 0 && <p>If you sold it all now <span className={`tnum ml-1 font-mono ${pnlTone(account.open_usd)}`}>{fmtSigned(account.open_usd, amount)}</span></p>}
          </div>
          {rows.map((o) => (
            <TradeRow key={o.id} order={o} now={account?.open.find((x) => x.id === o.id)} action={o.status === "filled_paper" || o.status === "filled_live" ? <button type="button" className="btn-secondary shrink-0 !px-4" onClick={() => setAsk(o)}>{o.side === "SELL" ? "End now" : "Sell now"}</button> : undefined} />
          ))}
        </Card>
        ))
      )}
      <ConfirmModal
        open={Boolean(ask)}
        title={`Sell ${ask?.symbol} now?`}
        body={<p>{ask?.mode === "live" ? "This sells your real coins at the current price. It can't be undone." : "This ends the practice trade at the current price."}</p>}
        confirmLabel="Sell now"
        cancelLabel="Keep it"
        busy={busy}
        onCancel={() => setAsk(null)}
        onConfirm={() => void sell()}
      />
    </div>
  );
}

export function FinishedTrades() {
  const { trades, failed } = useTrades();
  const rest = (trades ?? []).filter((o) => !isOpen(o));
  const done = rest.filter((o) => !tradeFailed(o));
  const skipped = rest.filter(tradeFailed);
  const [shown, setShown] = useState(30);
  return (
    <div className="animate-fade-up space-y-4">
      <PageHead id="trades" title="Finished trades" intro="What each trade made or lost, after fees." />
      {failed && <Failed />}
      {!trades ? (failed ? null : <SkeletonRows n={3} h="h-16" />) : done.length === 0 ? (
        <Empty title="No finished trades yet" hint="Most trades take from a few hours to a few days." />
      ) : (
        <>
          <Card className="divide-y divide-slate-200 dark:divide-slate-800">{done.slice(0, shown).map((o) => <TradeRow key={o.id} order={o} />)}</Card>
          {done.length > shown && <button type="button" className="btn-secondary w-full" onClick={() => setShown(shown + 30)}>Show more</button>}
        </>
      )}
      {skipped.length > 0 && (
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-slate-600 dark:text-slate-300">Trades that were not placed ({skipped.length})</summary>
          <Card className="divide-y divide-slate-200 dark:divide-slate-800">{skipped.slice(0, 30).map((o) => <TradeRow key={o.id} order={o} />)}</Card>
        </details>
      )}
    </div>
  );
}
