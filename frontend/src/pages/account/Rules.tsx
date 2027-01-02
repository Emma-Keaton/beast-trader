import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Check, Minus } from "lucide-react";
import { api, type DeviceSettings, type RiskResult } from "../../lib/api";
import { useAppState } from "../../lib/state";
import { Choice, PageHead } from "../../components/Section";
import { RealArbitrage } from "../../components/RealArbitrage";
import { Help } from "../../components/Guide";
import { useToast } from "../../components/Toast";
import { Card, ConfirmModal, SkeletonRows } from "../../components/ui";

const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

type Readiness = Awaited<ReturnType<typeof api.liveReadiness>>;

function Checks({ readiness }: { readiness: Readiness }) {
  return (
    <ul className="space-y-2 text-sm">
      {readiness.checks.map((c) => (
        <li key={c.name} className="flex items-start gap-2">
          {c.passed ? <Check size={16} className="mt-0.5 shrink-0 text-green-500" aria-label="Done" /> : <Minus size={16} className="mt-0.5 shrink-0 text-amber-500" aria-label="Still needed" />}
          <span><span className="block first-letter:uppercase">{c.detail}</span>{!c.passed && (c.name === "backup_email" || c.name === "enough_money") && <Link to="/account/wallet" className="font-semibold text-brand-700 underline dark:text-brand-300">Open your Beast wallet</Link>}</span>
        </li>
      ))}
    </ul>
  );
}

const FundingAdvice = () => (
  <>
    <li>Only fund what you can afford to lose. Keep the rest somewhere Beast can't reach.</li>
    <li>One trade uses at most a tenth of your money. Beast stops buying for the day after losing 5%, and pauses until you agree to go on after losing 20%.</li>
    <li>Check in often. To stop, switch off Let Beast trade on the Home page. You can also sell everything there.</li>
  </>
);

/** Practice or real money, who decides, and how much is at stake. Each change is saved at once. */
export default function Rules() {
  const toast = useToast();
  const { refresh, wallet } = useAppState();
  const [s, setS] = useState<DeviceSettings | null>(null);
  const [risk, setRisk] = useState<RiskResult | null>(null);
  const [level, setLevel] = useState(50);
  const [ready, setReady] = useState<Readiness | null>(null);
  const [asking, setAsking] = useState(false);
  const [handsOff, setHandsOff] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const check = () => api.liveReadiness().then(setReady).catch(() => {});
  useEffect(() => {
    Promise.all([api.settings(), api.currentRisk()]).then(([v, r]) => { setS(v); setRisk(r); setLevel(r.profile.position); }).catch((e: Error) => setError(e.message));
    void check();
  }, []);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setBusy(false);
      void refresh();
      void check();
    }
  }

  const live = s?.trading_mode === "live";
  const exchange = Object.values(s?.exchanges ?? {}).some((x) => x.hasKey);
  const saveRisk = () => {
    if (risk?.chosen !== false && level === risk?.profile.position) return;
    void run(async () => setRisk({ ...(await api.risk(level)), chosen: true }));
  };
  // Going back to practice never needs a second question.
  const toPractice = () => run(async () => {
    await api.setTradingMode("paper");
    setS((p) => ({ ...p, trading_mode: "paper" }));
    toast("success", "You are using practice money again");
  });

  return (
    <div className="animate-fade-up max-w-3xl space-y-5">
      <PageHead id="rules" back={{ to: "/account", label: "Account" }} title="Trading rules" />
      {error && <p role="alert" className="rounded-control bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">{error}</p>}
      {!s || !risk ? (error ? null : <SkeletonRows n={4} />) : (
        <>
          <Card className="space-y-4 p-5">
            <Choice
              legend="Which money?"
              value={live ? "live" : "paper"}
              disabled={busy}
              onChange={(v) => {
                if (v === "paper") void toPractice();
                else if (ready?.ready) setAsking(true);
                else toast("info", ready ? "Finish the open steps below first" : "Still checking. Try again in a moment.");
              }}
              options={[
                { value: "paper", title: "Practice money", hint: "Real prices, pretend money. Good for testing a tip source, even after you have gone live." },
                { value: "live", title: "Real money", hint: "Places real orders on your exchange or Beast wallet." },
              ]}
            />
            {live && ready?.open === false && <p role="alert" className="rounded-control bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">Real money is closed for the whole app right now, so nothing new is bought. Coins you already hold are still sold at their stop loss or target.</p>}
            {live && <p className="text-sm text-slate-600 dark:text-slate-300">Switching to practice doesn't sell what you hold. Beast stops watching those coins until you switch back, so sell them first if you want to be out.</p>}
            {!live && ready && !ready.ready && (
              <div className="rounded-control border border-slate-200 p-4 dark:border-slate-700">
                <p className="mb-2 text-sm font-semibold">Real money is locked until all of these are done</p>
                <Checks readiness={ready} />
              </div>
            )}
          </Card>

          <Card className="p-5">
            <Choice
              legend={live ? "With real money, who decides?" : "With practice money, who decides?"}
              value={(live ? s.trade_authority : s.practice_authority) ?? (live ? "approve" : "auto")}
              disabled={busy}
              onChange={(v) => live && v === "auto" ? setHandsOff(true) : void run(async () => setS(await api.saveSettings(live ? { trade_authority: v } : { practice_authority: v })))}
              options={[
                { value: "approve", title: "Ask me first", hint: "You confirm every purchase. A good way to start." },
                { value: "auto", title: "Trade by itself", hint: "Beast buys and sells alone, inside your limits." },
              ]}
            />
            {!live && <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">This is for practice only. You choose again when you switch to real money{s.trade_authority === "auto" ? ", where Beast is set to trade by itself" : ", which starts with Ask me first"}.</p>}
            {live && s.trade_authority === "auto" && <div className="mt-4 rounded-control border border-red-600/60 p-4 text-sm"><p className="font-semibold">Beast is trading real money without asking</p><ul className="mt-2 list-disc space-y-1 pl-5 text-slate-600 dark:text-slate-300"><FundingAdvice /></ul></div>}
            <Help topic="live" label="Compare these" />
          </Card>

          {ready && <Card className="px-5 py-4"><RealArbitrage r={ready.real_arbitrage} /></Card>}

          <Card className="p-5">
            <h2 id="risk-label" className="font-display font-bold">How much risk?</h2>
            <input type="range" min={0} max={100} step={5} value={level} disabled={busy} aria-labelledby="risk-label" aria-valuetext={risk.profile.sectorLabel} className="mt-4 h-10 w-full accent-teal-600"
              onChange={(e) => setLevel(Number(e.target.value))} onPointerUp={saveRisk} onKeyUp={saveRisk} onBlur={saveRisk} />
            <div className="flex justify-between text-xs text-slate-500 dark:text-slate-400"><span>Careful</span><span>Balanced</span><span>Bold</span></div>
            <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
              {[
                ["Most in one trade", money(risk.profile.maxOrderUsd)],
                ["Stops for the day after losing", money(risk.profile.maxDailyLossUsd)],
                ["Trades open at once", String(risk.profile.maxOpenPositions)],
                ["Only acts when this sure", `${Math.round(risk.profile.minConfidence * 100)}%`],
              ].map(([k, v]) => <div key={k}><dt className="text-xs text-slate-500 dark:text-slate-400">{k}</dt><dd className="tnum font-semibold">{v}</dd></div>)}
            </dl>
            <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">With real money, one trade also never uses more than a tenth of what you have.</p>
            {!live && <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">Practice follows these too. With a practice balance above $1,000, the amounts grow with it.</p>}
            {risk.profile.sector === "aggressive" && <p className="mt-3 text-sm text-red-700 dark:text-red-300">Most people lose money at this level. It doesn't make Beast smarter, it only puts more at stake.</p>}
            {!risk.chosen && <button type="button" className="btn-secondary mt-4" disabled={busy} onClick={saveRisk}>Use these limits</button>}
          </Card>
        </>
      )}

      <ConfirmModal
        open={handsOff}
        title="Let Beast trade real money by itself?"
        destructive
        busy={busy}
        confirmLabel="Yes, trade by itself"
        cancelLabel="Keep asking me"
        onCancel={() => setHandsOff(false)}
        onConfirm={() => void run(async () => { setS(await api.saveSettings({ trade_authority: "auto" })); setHandsOff(false); })}
        body={
          <>
            <p>Beast will buy and sell day and night without asking, even when the app is closed. It can use:</p>
            <ul className="list-disc space-y-1 pl-5">
              <li>{exchange ? "the exchange you connected" : "your exchange, once you connect one"}</li>
              <li>{wallet?.connected ? <>your Beast wallet, on {wallet.chains.map((c) => c.label).join(", ")}</> : "your Beast wallet, once it is set up, on every chain Beast supports"}</li>
            </ul>
            <p>On each chain it can only spend the USDC you put there. A chain with no money is left alone.</p>
            <ul className="list-disc space-y-1 pl-5"><FundingAdvice /></ul>
          </>
        }
      />

      <ConfirmModal
        open={asking}
        title="Start using real money?"
        destructive
        busy={busy}
        confirmLabel="Yes, use real money"
        cancelLabel="Stay in practice"
        onCancel={() => setAsking(false)}
        onConfirm={() => void run(async () => {
          // The server checks everything again before it agrees.
          await api.setTradingMode("live", true);
          setS((p) => ({ ...p, trading_mode: "live" }));
          setAsking(false);
          toast("success", "Real money is on");
        })}
        body={
          <>
            <p>From now on Beast places <strong>real orders with your own money</strong>. A profit in practice doesn't mean a profit here. You can lose some or all of it.</p>
            <p><strong>Only fund what you can manage.</strong> Put in an amount you can afford to lose, and set your limits on this page first. You can go back to practice at any time.</p>
          </>
        }
      />
    </div>
  );
}
