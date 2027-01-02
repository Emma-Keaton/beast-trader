import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Check } from "lucide-react";
import { api, type ArbitrageSetup } from "../../lib/api";
import { useCurrency } from "../../lib/CurrencyContext";
import { Help } from "../../components/Guide";
import { RealArbitrage } from "../../components/RealArbitrage";
import { PageHead } from "../../components/Section";
import { useToast } from "../../components/Toast";
import { Card, SkeletonRows, cx } from "../../components/ui";

const list = (names: string[]) => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

function Row({ n, done, title, children, action }: { n: number; done: boolean; title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <li className="flex gap-3 px-4 py-4">
      <span className={cx("grid h-7 w-7 shrink-0 place-items-center rounded-full text-sm font-bold", done ? "bg-brand-600 text-white" : "bg-brand-500/15 text-brand-700 dark:text-brand-300")}>{done ? <Check size={16} aria-label="Done" /> : n}</span>
      <div className="min-w-0 flex-1 text-sm">
        <p className="pt-0.5 font-semibold">{title}</p>
        <div className="mt-1 space-y-1 text-slate-600 dark:text-slate-300">{children}</div>
        {!done && action && <div className="mt-3">{action}</div>}
      </div>
    </li>
  );
}

/** Everything real-money arbitrage needs, checked against the person's own accounts. */
export default function Arbitrage() {
  const toast = useToast();
  const { amount } = useCurrency();
  const [a, setA] = useState<ArbitrageSetup | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api.arbitrageSetup().then((x) => { setA(x); setError(""); }).catch((e: Error) => setError(e.message)), []);
  useEffect(() => { void load(); }, [load]);

  async function change(on: boolean) {
    setBusy(true);
    try {
      await api.saveSettings({ real_arbitrage: on });
      await load();
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const connected = a?.exchanges.filter((e) => e.connected) ?? [];
  const min = a ? amount(a.enough_usd) : "";
  return (
    <div className="animate-fade-up max-w-3xl space-y-5">
      <PageHead back={{ to: "/account", label: "Account" }} title="Arbitrage" intro="Buy a coin where it is cheap and sell it where it is dear, at the same moment." />
      <Help topic="arbitrage" label="How it works, with an example" />
      <Card className="p-4 text-sm"><p><strong>With practice money it already runs by itself.</strong> There is nothing to connect. The steps below are only for real money.</p></Card>
      {error && <Card className="p-4 text-sm"><p>{error}</p><button type="button" className="btn-secondary mt-3" onClick={() => void load()}>Try again</button></Card>}
      {!a ? (error ? null : <SkeletonRows n={4} />) : (
        <>
          <Card>
            <ol className="divide-y divide-slate-200 dark:divide-slate-800">
              <Row n={1} done={a.steps.exchanges} title="Connect two exchanges" action={<Link to="/account/exchanges" className="btn-primary">Connect an exchange</Link>}>
                <p>Any two of {list(a.exchanges.map((e) => e.label))}. Each has its own steps for making a key.</p>
                {connected.length > 0 && <p>{connected.map((e) => `${e.label}: ${e.ok ? "connected" : "can't be read, check its key"}`).join(". ")}.</p>}
              </Row>
              <Row n={2} done={a.steps.dollars} title="Keep USDT on one of them">
                <p>At least {min}. This pays for the buying side.</p>
                {connected.some((e) => e.usdt !== null) && <p>{connected.filter((e) => e.usdt !== null).map((e) => `${e.label}: ${amount(e.usdt!)}`).join(". ")}.</p>}
              </Row>
              <Row n={3} done={a.steps.coins} title="Hold a coin on the other one">
                <p>At least {min} of a coin whose price often differs. Beast sells it there while it buys the same amount on the first exchange, so you end up with just as many coins.</p>
                {a.usual.length > 0 && (
                  <div className="rounded-control bg-slate-100 p-3 dark:bg-slate-800/60">
                    <p className="font-semibold">Most common gaps in the last {a.days} days</p>
                    <ul className="mt-1 space-y-1">{a.usual.map((g) => <li key={g.symbol + g.sell}><strong>{g.symbol}</strong>, held on {g.sell_name}, bought on {list(g.buy_names)}: {g.times === 1 ? "once" : `${g.times} times`}</li>)}</ul>
                    <p className="mt-2 text-xs">This shows what happened, and is not advice to buy. While you hold a coin, its price can fall by more than arbitrage earns.</p>
                  </div>
                )}
              </Row>
              <Row n={4} done={a.steps.automatic} title="Let Beast trade real money by itself" action={<Link to="/account/rules" className="btn-secondary">Open trading rules</Link>}>
                <p>A gap lasts seconds, so there is no time to ask you first. Choose Real money and Trade by itself.</p>
              </Row>
              <Row n={5} done={a.steps.proven} title="Wait until the strategy is Proven">
                <p>It has to make money with practice trades first. Nothing for you to do here.</p>
              </Row>
            </ol>
          </Card>
          <Card className="px-5 py-4"><RealArbitrage r={a} busy={busy} onChange={change} setup /></Card>
          <p className="muted-caption text-xs">Beast never moves coins between exchanges. When one side runs low, you move them yourself.</p>
        </>
      )}
    </div>
  );
}
