import { useEffect, useState } from "react";
import { Outlet } from "react-router-dom";
import { api, type Results, type Strategy, type StrategyReport } from "../lib/api";
import { useCurrency } from "../lib/CurrencyContext";
import { strategyName } from "../lib/features";
import { PracticeProgress } from "../components/Practice";
import { PageHead, Switch, Tabs } from "../components/Section";
import { useToast } from "../components/Toast";
import { Card, ConfirmModal, SkeletonRows, cx } from "../components/ui";

export function AiLayout() {
  return (
    <div className="max-w-3xl space-y-5">
      <Tabs label="AI" tabs={[{ to: "/ai", label: "Strategies" }, { to: "/ai/tips", label: "Tips" }]} />
      <Outlet />
    </div>
  );
}

const SOURCE_NAMES: Record<string, string> = { binance: "Binance", okx: "OKX", coinbase: "Coinbase", gate: "Gate.io", futures: "Futures bets", wallets: "Big wallets", pools: "On-chain pools", breadth: "The 100 largest coins" };

const REFUSED = [["model", "It expected a loss"], ["evidence", "Big traders were doing the opposite"], ["tips", "Tips it did not trade"]] as const;

const LEVEL: Record<Strategy["level"], { word: string; tone: string; means: string }> = {
  proven: { word: "Proven", tone: "bg-green-600/15 text-green-700 dark:text-green-300", means: "Passed every check. It may use real money if you switch that on." },
  promising: { word: "Promising", tone: "bg-sky-500/15 text-sky-700 dark:text-sky-300", means: "Making money in practice so far. Practice only until it is proven." },
  learning: { word: "Learning", tone: "bg-violet-500/15 text-violet-700 dark:text-violet-300", means: "Too few practice trades to judge. Practice only." },
  weak: { word: "Resting", tone: "bg-amber-500/15 text-amber-800 dark:text-amber-300", means: "Losing in tests, so Beast is not using it for you. It keeps practising in the background and returns if it improves." },
  preparing: { word: "Getting ready", tone: "bg-slate-500/15 text-slate-600 dark:text-slate-300", means: "Being tested on past prices for the first time." },
};

function ResultLine({ label, r }: { label: string; r?: Results }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-4 text-sm">
      <dt className="text-slate-500 dark:text-slate-400">{label}</dt>
      <dd className="tnum">{r?.trades ? `${r.trades} trades, ${Math.round((r.win_rate ?? 0) * 100)}% won, ${(r.average ?? 0) >= 0 ? "+" : "−"}${Math.abs((r.average ?? 0) * 100).toFixed(2)}% on average` : "No trades yet"}</dd>
    </div>
  );
}

const pct = (x: number, digits = 2) => `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(digits)}%`;

/** What arbitrage sees right now, so a quiet day is not mistaken for a broken one. */
function ArbitrageNow({ id, a }: { id: string; a: StrategyReport["arbitrage"] }) {
  if (!a) return null;
  const [gap, fee] = [a.gaps.best[0], a.fees.best[0]];
  const text = id === "arb_gap"
    ? `Comparing ${a.gaps.coins} coins on ${a.gaps.exchanges.join(", ")}. ${!gap ? "" : gap.net > 0 ? `Widest gap now: ${gap.symbol}, ${pct(gap.net)} after fees.` : `No gap is wide enough now. The closest is ${gap.symbol}, ${pct(gap.net)} after fees.`}`
    : fee ? `Highest fee now: ${fee.symbol}, ${(fee.yearly * 100).toFixed(0)}% a year before costs.` : "No coin pays enough right now to cover the costs.";
  return <p className="mt-3 rounded-control bg-slate-500/10 px-3 py-2 text-sm">{text}</p>;
}

/** Arbitrage with real money. Closed for everyone until the owner opens it on the server. */
function RealArbitrage({ r, busy, onChange }: { r: StrategyReport["real_arbitrage"]; busy: boolean; onChange: (on: boolean) => Promise<void> }) {
  const [asking, setAsking] = useState(false);
  const note = "text-xs text-slate-500 dark:text-slate-400";
  if (!r?.open) return <p className={note}>Uses practice money. Arbitrage with real money is built, but not open in this app yet.</p>;
  return (
    <div className="border-t border-slate-200 pt-2 dark:border-slate-800">
      <Switch title="Use real money for this" checked={r.on} disabled={busy || (!r.on && !r.live)} onChange={(on) => (on ? setAsking(true) : void onChange(false))}
        hint={r.on ? "On. It trades real gaps once this strategy is proven." : r.live ? "Off. It uses practice money." : "Needs real money and Trade by itself, under Trading rules."} />
      {r.stopped && !r.on && <p role="alert" className="mt-2 rounded-control bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">It stopped itself: {r.stopped.reason}. Check your exchanges before you switch it on again.</p>}
      <ConfirmModal open={asking} title="Use real money for arbitrage?" destructive busy={busy} confirmLabel="Yes, use real money" cancelLabel="Not now" onCancel={() => setAsking(false)}
        onConfirm={() => void onChange(true).then(() => setAsking(false))}
        body={
          <>
            <p>Beast will buy a coin on one exchange and sell the same amount on another at the same moment. For this it needs:</p>
            <ul className="list-disc space-y-1 pl-5">
              <li>two connected exchanges</li>
              <li>USDT on the one that buys</li>
              <li>the coin itself on the one that sells. <strong>Beast sells coins you already hold there</strong> and buys the same amount on the other</li>
            </ul>
            <p>If only one side goes through, Beast trades the difference back, which can cost money. If that fails, it stops and tells you.</p>
          </>
        } />
    </div>
  );
}

export default function Strategies() {
  const toast = useToast();
  const { fmt } = useCurrency();
  const [report, setReport] = useState<StrategyReport | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState("");
  const [sharing, setSharing] = useState<boolean | null>(null);

  useEffect(() => {
    const load = () => api.strategies().then((r) => { setReport(r); setFailed(false); }).catch(() => setFailed(true));
    void load();
    api.signalPrefs().then((p) => setSharing(p.share_results)).catch(() => {});
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, []);

  async function change(key: string, save: () => Promise<unknown>, apply: (r: StrategyReport) => StrategyReport) {
    setBusy(key);
    try {
      await save();
      setReport((r) => r && apply(r));
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="animate-fade-up space-y-5">
      <PageHead id="strategies" title="Strategies" intro="The AI tests several ways of trading and keeps score of each one." />
      {failed && <p role="alert" className="rounded-control bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">We can't load the strategies right now. This page keeps trying by itself.</p>}
      {!report ? (failed ? null : <SkeletonRows n={4} />) : (
        <>
          <Card className="px-5 py-3">
            <Switch
              title="Let the AI trade for me"
              hint={report.autopilot ? "On. It copies trades from the strategies below into your account." : "Off. Nothing new is bought, and open trades still close as planned."}
              checked={report.autopilot}
              disabled={busy === "auto"}
              onChange={(on) => change("auto", () => api.saveSettings({ autopilot: on }), (r) => ({ ...r, autopilot: on }))}
            />
          </Card>

          <PracticeProgress practice={report.practice} />

          <ul className="space-y-3">
            {report.strategies.map((s) => {
              const l = LEVEL[s.level];
              return (
                <li key={s.id}>
                  <Card className={cx("p-5", !s.on && "opacity-75")}>
                    <Switch title={<span className="font-display text-base">{s.name}{s.by_ai && <span className="chip ml-2 bg-violet-500/10 align-middle font-sans text-violet-700 dark:text-violet-300">Written by the AI</span>}</span>} hint={s.plain} checked={s.on} disabled={busy === s.id}
                      onChange={(on) => change(s.id, () => api.setStrategy(s.id, on), (r) => ({ ...r, strategies: r.strategies.map((x) => (x.id === s.id ? { ...x, on } : x)) }))} />
                    <p className="mt-3 text-sm"><span className={cx("mr-2 inline-block rounded-full px-2.5 py-1 text-xs font-semibold", l.tone)}>{l.word}</span>{l.means}</p>
                    {s.arbitrage && <ArbitrageNow id={s.id} a={report.arbitrage} />}
                    {s.paused && <p className="mt-2 text-sm text-amber-700 dark:text-amber-300">Paused for everyone at the moment, so it makes no new trades for you.</p>}
                    {s.level !== "preparing" && (
                      <dl className="mt-3 space-y-1">
                        <ResultLine label="Practice, all users" r={s.practice} />
                        {s.practice_only ? <p className="text-xs text-slate-500 dark:text-slate-400">{s.id === "arb_carry" ? "This one uses practice money only. It can't place real orders." : s.arbitrage ? "Arbitrage can't be tested on past prices, so it needs more practice than the others." : s.collecting ? "It is still collecting examples from every chain. It starts buying once it has enough, which takes a few weeks." : "New coins have no price history to test on, so this one needs more practice than the others."}</p> : <ResultLine label="On past prices" r={s.held_out} />}
                      </dl>
                    )}
                    {s.id === "arb_gap" && <div className="mt-2"><RealArbitrage r={report.real_arbitrage} busy={busy === "real"} onChange={(on) => change("real", () => api.saveSettings({ real_arbitrage: on }), (r) => ({ ...r, real_arbitrage: r.real_arbitrage && { ...r.real_arbitrage, on, stopped: null } }))} /></div>}
                    {s.missing.length > 0 && (
                      <details className="mt-2 text-sm">
                        <summary className="flex min-h-10 cursor-pointer items-center font-semibold text-slate-600 dark:text-slate-300">What it still has to show</summary>
                        <ul className="list-disc space-y-1 pl-5 text-slate-600 dark:text-slate-300">{s.missing.map((m) => <li key={m}>{m}</li>)}</ul>
                      </details>
                    )}
                    {s.trial && <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">A newer version is being tried out beside this one. It takes over only if it does better.</p>}
                  </Card>
                </li>
              );
            })}
          </ul>
          <p className="muted-caption">{report.writing
            ? `The AI also writes its own strategies, once a week. Last time it tried ${report.writing.tried.toLocaleString()} ideas, tested the best ${report.writing.checked} on prices they had not seen, and ${report.writing.added.length ? `added ${report.writing.added.join(" and ")}` : "added none, because none was good enough"}.`
            : "The AI also writes its own strategies, once a week. Those that pass its tests appear in this list."}</p>

          <section>
            <h2 className="mb-1 font-display text-lg font-bold">Who the AI listens to</h2>
            <p className="muted-caption mb-2">After each practice trade it checks which sources were right, and trusts those more.</p>
            {Object.keys(report.sources?.cases ?? {}).length === 0 ? (
              <p className="muted-caption">No results yet. For now every source counts the same.</p>
            ) : (
              <Card className="divide-y divide-slate-200 dark:divide-slate-800">
                {Object.entries(report.sources!.cases).map(([id, n]) => {
                  const w = report.sources!.weights[id];
                  const base = id === "breadth" ? 0 : 1;
                  return (
                    <div key={id} className="flex justify-between gap-3 px-4 py-3 text-sm">
                      <span>{SOURCE_NAMES[id] ?? id}</span>
                      <span className="text-right text-slate-500 dark:text-slate-400">{w === undefined ? `${n} of 30 trades checked` : w > base + 0.1 ? "Trusted more" : w < base - 0.1 ? "Trusted less" : id === "breadth" ? "Only watched" : "Counts as normal"}</span>
                    </div>
                  );
                })}
              </Card>
            )}
          </section>

          <section>
            <h2 className="mb-1 font-display text-lg font-bold">What the AI turned down</h2>
            <p className="muted-caption mb-2">It follows these to the end too, to learn whether saying no was right.</p>
            <Card className="divide-y divide-slate-200 dark:divide-slate-800">
              {REFUSED.map(([id, label]) => {
                const r = report.blocked?.[id];
                return (
                  <div key={id} className="flex justify-between gap-3 px-4 py-3 text-sm">
                    <span>{label}</span>
                    <span className="text-right text-slate-500 dark:text-slate-400">{!r?.trades ? "None finished yet" : `${r.trades} finished, ${(r.average ?? 0) < 0 ? "would have lost" : "would have made"} ${Math.abs((r.average ?? 0) * 100).toFixed(2)}% on average`}</span>
                  </div>
                );
              })}
            </Card>
          </section>

          <section>
            <h2 className="mb-2 font-display text-lg font-bold">What everybody's trades teach it</h2>
            <Card className="space-y-4 p-4">
              <p className="text-sm">{report.referee?.record
                ? `One shared model learned from ${Object.values(report.referee.record.learned_from).reduce((a, b) => a + b, 0).toLocaleString()} trades: the strategies', tips', and yours and other people's. ${report.referee.has_vote ? "Turning trades down has helped, so it may now warn you off a tip." : "Turning trades down has not clearly helped yet, so it only watches for now."}`
                : "One shared model learns from the strategies' trades, tips, and everybody's own trades. It starts once enough of them are finished."}</p>
              {sharing !== null && (
                <Switch title="Let my finished trades help train it" checked={sharing} disabled={busy === "share"} onChange={(on) => {
                  setBusy("share");
                  api.saveSignalPrefs({ share_results: on }).then((p) => setSharing(p.share_results)).catch((e) => toast("error", (e as Error).message)).finally(() => setBusy(""));
                }} hint="Only the coin, time, direction, prices and result are used. Never your name, balance or trade size." />
              )}
            </Card>
          </section>

          <section>
            <h2 className="mb-2 font-display text-lg font-bold">Latest trades the AI found</h2>
            {report.trades.length === 0 ? (
              <p className="muted-caption">None yet. It looks every ten minutes and only buys when a rule is met.</p>
            ) : (
              <Card className="divide-y divide-slate-200 dark:divide-slate-800">
                {report.trades.slice(0, 10).map((t) => (
                  <div key={t.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                    <div className="min-w-0">
                      <p className="font-semibold">{t.symbol} <span className="font-normal text-slate-500 dark:text-slate-400">{t.venue === "arb" ? "arbitrage" : `at ${fmt(Number(t.entry_price))}`}</span></p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">{report.strategies.find((s) => s.id === t.strategy)?.name ?? strategyName(t.strategy)}, {new Date(t.opened_at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</p>
                    </div>
                    <span className={cx("tnum shrink-0 font-mono text-sm font-semibold", t.status === "open" ? "text-slate-500 dark:text-slate-400" : Number(t.return_pct) >= 0 ? "text-green-600 dark:text-bull" : "text-red-600 dark:text-bear")}>
                      {t.status === "open" ? "Open" : `${(Number(t.return_pct) * 100).toFixed(t.venue === "arb" ? 2 : 1)}%`}
                    </span>
                  </div>
                ))}
              </Card>
            )}
            {report.last_learned && <p className="muted-caption mt-3 text-xs">The AI last studied its results on {new Date(report.last_learned).toLocaleString(undefined, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}. It does this every six hours.</p>}
          </section>
        </>
      )}
    </div>
  );
}
