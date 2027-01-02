import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Check } from "lucide-react";
import { api, type ArbitragePlan, type ArbitrageSetup } from "../../lib/api";
import { useCurrency } from "../../lib/CurrencyContext";
import { Help } from "../../components/Guide";
import { MoneyTag } from "../../components/Money";
import { PageHead } from "../../components/Section";
import { useToast } from "../../components/Toast";
import { Card, ConfirmModal, SkeletonRows, cx } from "../../components/ui";

const list = (names: string[]) => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

function Row({ n, done, title, children, action }: { n: number; done: boolean; title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <li className="flex gap-3 px-4 py-4">
      <span className={cx("grid h-7 w-7 shrink-0 place-items-center rounded-full text-sm font-bold", done ? "bg-brand-600 text-white" : "bg-brand-500/15 text-brand-700 dark:text-brand-300")}>{done ? <Check size={16} aria-label="Done" /> : n}</span>
      <div className="min-w-0 flex-1 text-sm">
        <p className="pt-0.5 font-semibold">{title}</p>
        <div className="mt-1 space-y-1 text-slate-600 dark:text-slate-300">{children}</div>
        {action && <div className="mt-3">{action}</div>}
      </div>
    </li>
  );
}

/** Real-money price gaps: two exchanges, dollars on both, and one Start button. */
export default function Arbitrage() {
  const toast = useToast();
  const { amount } = useCurrency();
  const [a, setA] = useState<ArbitrageSetup | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [value, setValue] = useState("");
  const [plan, setPlan] = useState<ArbitragePlan | null>(null);
  const [selling, setSelling] = useState(false);
  const load = useCallback(() => api.arbitrageSetup().then((x) => { setA(x); setValue((v) => v || String(x.total.suggested)); setError(""); }).catch((e: Error) => setError(e.message)), []);
  useEffect(() => { void load(); }, [load]);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setBusy(false);
      await load();
    }
  }
  const total = Number(value);
  const look = () => run(async () => {
    const p = await api.arbitragePlan(total);
    if (p.problem) toast("error", p.problem);
    else setPlan(p);
  });
  const start = (agreed: ArbitragePlan) => run(async () => {
    const r = await api.startArbitrage(agreed.total_usd ?? total, agreed).finally(() => setPlan(null));
    toast("success", r.waiting ? "Noted. We'll message you when it's ready." : "Started. Beast is watching for gaps.");
  });
  const stop = (sell: boolean) => run(async () => {
    const r = await api.stopArbitrage(sell).finally(() => setSelling(false));
    if (r.error) toast("error", `Stopped, but not everything was sold. ${r.error}.`);
    else toast("success", r.sold ? "Stopped, and the coins are sold" : "Stopped");
  });

  const connected = a?.exchanges.filter((e) => e.connected) ?? [];
  const name = (id: string) => a?.exchanges.find((e) => e.id === id)?.label ?? id;
  /** Everybody waits until the admin opened it and the strategy has proved itself. */
  const practising = !a?.open || !a.steps.proven;
  const ok = a && value !== "" && total >= a.total.min && total <= a.total.max;
  const s = a?.started;

  return (
    <div className="animate-fade-up max-w-3xl space-y-5">
      <PageHead back={{ to: "/account", label: "Account" }} title="Price gaps between exchanges" intro="Buy a coin where it is cheap and sell it where it is dear, at the same moment." />
      <Help topic="arbitrage" label="How it works, with an example" />
      {error && <Card className="p-4 text-sm"><p>{error}</p><button type="button" className="btn-secondary mt-3" onClick={() => void load()}>Try again</button></Card>}
      {!a ? (error ? null : <SkeletonRows n={4} />) : (
        <>
          {practising && <Card className="p-4 text-sm"><p><strong>Practising for now. We'll message you when it's ready.</strong> With practice money it already runs by itself, so there is nothing to set up for that.</p></Card>}
          {a.stopped && !a.on && <p role="alert" className="rounded-control bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">It stopped itself: {a.stopped.reason}. Look at your exchanges before you start it again.</p>}

          {s ? (
            <Card className="space-y-4 p-5 text-sm">
              <div className="flex items-center justify-between gap-3"><h2 className="font-display text-lg font-bold">{a.on ? "Running" : "Stopped"}</h2><MoneyTag live /></div>
              <p>Beast bought {amount(s.paid_usd)} of <strong>{s.symbol}</strong> and uses it between {name(s.home)} and {name(s.away)}. The most it can use is {amount(s.total_usd)}.</p>
              <p className="muted-caption">{a.on ? "It only takes gaps that cover every fee, so quiet days are normal." : "No new gaps are taken. The coins are still yours, and their price can change."}</p>
              {!a.steps.automatic && <p className="text-amber-700 dark:text-amber-300">It needs Real money and Trade by itself. <Link to="/account/rules" className="font-semibold underline">Open trading rules</Link></p>}
              <div className="flex flex-wrap gap-2">
                {a.on ? <button type="button" className="btn-secondary" disabled={busy} onClick={() => void stop(false)}>Stop</button>
                  : <button type="button" className="btn-primary" disabled={busy || !a.open} onClick={() => void start({ total_usd: s.total_usd })}>Start again</button>}
                <button type="button" className="btn-secondary" disabled={busy} onClick={() => setSelling(true)}>Sell the coins and end it</button>
              </div>
            </Card>
          ) : a.waiting ? (
            <Card className="space-y-3 p-5 text-sm">
              <h2 className="font-display text-lg font-bold">You're on the list</h2>
              <p>We'll send you a Telegram message when it's ready. Then you see which coin Beast would buy, and nothing is bought before you agree.</p>
              <button type="button" className="btn-secondary" disabled={busy} onClick={() => void stop(false)}>Take me off the list</button>
            </Card>
          ) : (
            <Card>
              <ol className="divide-y divide-slate-200 dark:divide-slate-800">
                <Row n={1} done={a.steps.exchanges} title="Connect two exchanges" action={!a.steps.exchanges && <Link to="/account/exchanges" className="btn-primary">{connected.length ? "Connect the second one" : "Connect the first one"}</Link>}>
                  <p>Any two of {list(a.exchanges.map((e) => e.label))}. One at a time, and Beast checks that each one works.</p>
                  {connected.length > 0 && <p>{connected.map((e) => `${e.label}: ${e.ok ? "connected" : "can't be read, check its connection code"}`).join(". ")}.</p>}
                </Row>
                <Row n={2} done={a.steps.dollars} title="Put USDT on both">
                  <p>At least {amount(a.enough_usd)} on each. USDT is a coin that stays at about $1.</p>
                  {connected.some((e) => e.usdt !== null) && <p>{connected.filter((e) => e.usdt !== null).map((e) => `${e.label}: ${amount(e.usdt!)}`).join(". ")}.</p>}
                </Row>
                {!practising && !a.steps.automatic && (
                  <Row n={3} done={false} title="Let Beast trade by itself" action={<Link to="/account/rules" className="btn-secondary">Open trading rules</Link>}>
                    <p>A gap lasts seconds, so there is no time to ask you first. Choose Real money and Trade by itself.</p>
                  </Row>
                )}
                <Row n={!practising && !a.steps.automatic ? 4 : 3} done={false} title="Tap Start" action={<button type="button" className="btn-primary" disabled={busy || !ok || !a.steps.exchanges || !a.steps.dollars} onClick={() => void look()}>{busy ? "Checking" : "Start"}</button>}>
                  <label htmlFor="arb-total" className="field-label">The most Beast can use, in US dollars</label>
                  <input id="arb-total" className="input tnum" inputMode="decimal" autoComplete="off" value={value} onChange={(e) => setValue(e.target.value.replace(/[^\d.]/g, ""))} />
                  <p className={cx("text-xs", value && !ok && "text-red-700 dark:text-red-300")}>From ${a.total.min} to ${a.total.max.toLocaleString("en-US")}. You see the coin and the amount before anything is bought.</p>
                </Row>
              </ol>
            </Card>
          )}
          {!a.invited && <p className="muted-caption text-xs">Real money is open to invited testers only for now.</p>}
          <p className="muted-caption text-xs">Beast never moves money between exchanges. It evens out both sides by buying and selling on each.</p>
        </>
      )}

      <ConfirmModal open={Boolean(plan)} title={practising ? "This is what Beast would do" : `Buy ${plan?.symbol} and start?`} destructive={!practising} busy={busy} confirmLabel={practising ? "Tell me when it's ready" : "Agree and start"} cancelLabel="Not now"
        onCancel={() => setPlan(null)} onConfirm={() => plan && void start(plan)}
        body={plan && (
          <>
            <p>Buy about <strong>{amount(plan.buy_usd ?? 0)} of {plan.symbol}</strong> on {plan.home_name}, and keep the rest in USDT on {plan.away_name}. This coin had the most gaps between your two exchanges in the last month: {plan.times}.</p>
            <p>Then, whenever a gap covers every fee, Beast sells on the dear side and buys on the cheap one.</p>
            <p><strong>The risk:</strong> while you hold {plan.symbol}, its price can fall by more than the gaps earn. If only one side of a trade goes through, Beast trades the difference back, which can cost money.</p>
            {practising ? <p><strong>Nothing is bought now.</strong> When it's ready we message you, and you decide then.</p> : <p>This uses your real money. You can stop and sell the coins at any time.</p>}
          </>
        )} />
      <ConfirmModal open={selling} title={`Sell your ${s?.symbol} and end it?`} confirmLabel="Sell and end" cancelLabel="Keep it" busy={busy} onCancel={() => setSelling(false)} onConfirm={() => void stop(true)}
        body={<p>Beast sells the coins it bought for this, on both exchanges, at the current price. The USDT stays on your exchanges.</p>} />
    </div>
  );
}
