import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { api, type Order, type StrategyReport } from "../lib/api";
import { useCurrency } from "../lib/CurrencyContext";
import { fmtSigned, isOpen } from "../lib/format";
import { useAppState } from "../lib/state";
import { SetupChecklist, TourCard } from "../components/Onboarding";
import { PracticeProgress } from "../components/Practice";
import { PracticeCard, usePractice } from "../components/PracticeAccount";
import { PageHead } from "../components/Section";
import { TradeRow } from "../components/TradeRow";
import { Card, Empty, SkeletonRows } from "../components/ui";

export default function Home() {
  const { pending, mode } = useAppState();
  const { amount } = useCurrency();
  const [trades, setTrades] = useState<Order[] | null>(null);
  const [report, setReport] = useState<StrategyReport | null>(null);
  const [failed, setFailed] = useState(false);
  const [picks, setPicks] = useState<number | null>(null);
  const practising = mode === "paper";
  const { account, setAccount } = usePractice(practising);

  useEffect(() => {
    const load = () =>
      Promise.all([api.trades().then(setTrades), api.strategies().then(setReport), api.watchlist().then((w) => setPicks(w.filter((x) => x.trade).length))]).then(() => setFailed(false)).catch(() => setFailed(true));
    void load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, []);

  const live = mode === "live";
  const mine = (trades ?? []).filter((o) => (o.mode === "live") === live);
  const open = mine.filter(isOpen);
  const done = mine.filter((o) => o.status === "settled");
  const total = done.reduce((s, o) => s + (Number(o.pnl_usd) || 0), 0);

  return (
    <div className="animate-fade-up max-w-3xl space-y-5">
      <PageHead id="home" title="Home" />

      {failed && <p role="alert" className="rounded-control bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">We can't reach the server right now. This page keeps trying by itself.</p>}

      {pending > 0 && (
        <Link to="/trades" className="flex min-h-14 items-center justify-between gap-3 rounded-card bg-amber-500 px-5 py-3 font-semibold text-slate-950">
          {pending === 1 ? "A trade is waiting for your answer" : `${pending} trades are waiting for your answer`} <ChevronRight size={18} />
        </Link>
      )}

      <TourCard />

      {practising ? (
        <PracticeCard account={account} report={report} picks={picks}
          onAccount={(a) => { setAccount(a); void api.trades().then(setTrades).catch(() => {}); }}
          onAutopilot={(on) => setReport((r) => r && { ...r, autopilot: on })} />
      ) : live ? <Card className="p-5">
        <p className="muted-caption">Real money result so far</p>
        <p className={`tnum mt-1 font-mono text-3xl font-semibold ${total > 0 ? "text-green-600 dark:text-bull" : total < 0 ? "text-red-600 dark:text-bear" : ""}`}>{trades ? fmtSigned(total, amount) : "…"}</p>
        <p className="muted-caption mt-1">
          {!trades ? "Loading" : done.length || open.length ? `${done.length} finished, ${open.length} still open` : "No real trades yet."}
        </p>
      </Card> : null}

      {report && !live && <PracticeProgress practice={report.practice} />}
      <SetupChecklist proven={Boolean(report?.practice.proven)} />

      <section>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="font-display text-lg font-bold">What you hold</h2>
          <Link to="/trades/open" className="flex min-h-10 items-center text-sm font-semibold text-brand-700 dark:text-brand-300">All trades</Link>
        </div>
        {!trades ? (
          failed ? null : <SkeletonRows n={2} h="h-16" />
        ) : open.length ? (
          <Card className="divide-y divide-slate-200 dark:divide-slate-800">{open.slice(0, 4).map((o) => <TradeRow key={o.id} order={o} now={account?.open.find((x) => x.id === o.id)} />)}</Card>
        ) : (
          <Empty title="Nothing right now" hint="When Beast buys something, it shows here with the price it plans to sell at." />
        )}
      </section>
    </div>
  );
}
