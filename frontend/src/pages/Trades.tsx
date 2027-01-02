import { useCallback, useEffect, useState } from "react";
import { Outlet } from "react-router-dom";
import { api, type Order, type Portfolio } from "../lib/api";
import { useAppState } from "../lib/state";
import { useCurrency } from "../lib/CurrencyContext";
import { fmtSigned, isOpen, tradeFailed } from "../lib/format";
import { useToast } from "../components/Toast";
import { MoneyTag, pnlTone, usePortfolio } from "../components/Money";
import { TradeRow } from "../components/TradeRow";
import { PageHead, Tabs } from "../components/Section";
import { Card, ConfirmModal, Empty, SkeletonRows, cx } from "../components/ui";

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
            <TradeRow key={o.id} order={o} now={account?.open.find((x) => x.id === o.id)} action={o.status === "filled_paper" || o.status === "filled_live" ? <button type="button" className="btn-secondary shrink-0 !px-4" onClick={() => setAsk(o)}>{o.side === "SELL" || o.venue === "arb" ? "End now" : "Sell now"}</button> : undefined} />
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

/** How the finished trades add up to the balance on the Home page. */
function Ledger({ a }: { a: Portfolio }) {
  const { amount } = useCurrency();
  const other = a.finished - a.arbitrage.trades;
  const line = (label: string, value: string, tone = "") => <div key={label} className="flex justify-between gap-4"><dt>{label}</dt><dd className={cx("tnum font-mono", tone)}>{value}</dd></div>;
  return (
    <Card className={cx("space-y-3 p-4", a.mode === "live" && "!border-red-600/70")}>
      <MoneyTag live={a.mode === "live"} />
      <dl className="space-y-1.5 text-sm">
        {a.start_usd !== null && line("You started with", amount(a.start_usd))}
        {line(`Trades (${other})`, fmtSigned(a.finished_usd - a.arbitrage.usd, amount), pnlTone(a.finished_usd - a.arbitrage.usd))}
        {line(`Arbitrage (${a.arbitrage.trades})`, fmtSigned(a.arbitrage.usd, amount), pnlTone(a.arbitrage.usd))}
        {a.open_usd !== 0 && line("Still open", fmtSigned(a.open_usd, amount), pnlTone(a.open_usd))}
        <div className="flex justify-between gap-4 border-t border-slate-200 pt-2 font-semibold dark:border-slate-800"><dt>Your balance now</dt><dd className="tnum font-mono">{a.value_usd === null ? "Not known" : amount(a.value_usd)}</dd></div>
      </dl>
    </Card>
  );
}

/** The practice balance after each finished trade, counted back from what they add up to now. */
function balances(a: Portfolio | null, done: Order[]): Map<string, number> {
  const out = new Map<string, number>();
  if (!a || a.mode !== "paper" || a.start_usd === null) return out;
  let left = a.start_usd + a.finished_usd;
  const mine = done.filter((o) => o.mode !== "live" && o.settled_at && (!a.since || o.settled_at >= a.since)).sort((x, y) => String(y.settled_at).localeCompare(String(x.settled_at)));
  for (const o of mine) {
    out.set(o.id, left);
    left -= Number(o.pnl_usd) || 0;
  }
  return out;
}

const KINDS = [["all", "All"], ["arb", "Arbitrage"], ["other", "Other trades"]] as const;

export function FinishedTrades() {
  const { trades, failed } = useTrades();
  const { account } = usePortfolio();
  const [kind, setKind] = useState<(typeof KINDS)[number][0]>("all");
  const rest = (trades ?? []).filter((o) => !isOpen(o));
  const finished = rest.filter((o) => !tradeFailed(o)).sort((a, b) => String(b.settled_at ?? b.created_at).localeCompare(String(a.settled_at ?? a.created_at)));
  const after = balances(account, finished);
  const done = finished.filter((o) => kind === "all" || (o.venue === "arb") === (kind === "arb"));
  const skipped = rest.filter(tradeFailed);
  const [shown, setShown] = useState(30);
  return (
    <div className="animate-fade-up space-y-4">
      <PageHead id="trades" title="Finished trades" intro="What each trade made or lost, after fees." />
      {failed && <Failed />}
      {account && finished.length > 0 && <Ledger a={account} />}
      {finished.length > 0 && (
        <div role="group" aria-label="Which trades to show" className="flex flex-wrap gap-2">
          {KINDS.map(([id, label]) => <button key={id} type="button" aria-pressed={kind === id} onClick={() => setKind(id)} className={cx("min-h-10 rounded-full px-3.5 text-sm font-semibold", kind === id ? "bg-brand-600 text-white" : "bg-slate-200/70 text-slate-700 dark:bg-slate-800 dark:text-slate-200")}>{label}</button>)}
        </div>
      )}
      {!trades ? (failed ? null : <SkeletonRows n={3} h="h-16" />) : done.length === 0 ? (
        kind === "arb" ? <Empty title="No arbitrage trades yet" hint="Beast compares exchanges every two minutes, but a gap wide enough to cover the fees is rare. Each one it trades appears here and in your balance at once." />
          : <Empty title="No finished trades yet" hint="Most trades take from a few hours to a few days." />
      ) : (
        <>
          <Card className="divide-y divide-slate-200 dark:divide-slate-800">{done.slice(0, shown).map((o) => <TradeRow key={o.id} order={o} balance={after.get(o.id)} />)}</Card>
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
