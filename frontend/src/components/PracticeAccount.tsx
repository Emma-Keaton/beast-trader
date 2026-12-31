import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { api, type PracticeAccount, type StrategyReport, type Token } from "../lib/api";
import { useCurrency } from "../lib/CurrencyContext";
import { fmtSigned, tradeFailed } from "../lib/format";
import { Modal } from "./Modal";
import { Switch } from "./Section";
import { useToast } from "./Toast";
import { Card, cx } from "./ui";

export const pnlTone = (n: number) => (n > 0.004 ? "text-green-600 dark:text-bull" : n < -0.004 ? "text-red-600 dark:text-bear" : "");
const Skeleton = ({ className }: { className: string }) => <div aria-hidden className={cx("animate-pulse rounded-control bg-slate-200 dark:bg-slate-800", className)} />;
const pct = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n * 100).toFixed(1)}%`;

/** The practice account, refreshed while the page is open. Not loaded for someone using real money. */
export function usePractice(on: boolean) {
  const [account, setAccount] = useState<PracticeAccount | null>(null);
  const load = useCallback(async () => {
    // The last figures stay on screen if one refresh fails.
    if (on) await api.practice().then(setAccount).catch(() => {});
  }, [on]);
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 20_000);
    return () => clearInterval(t);
  }, [load]);
  return { account: on ? account : null, setAccount, load };
}

const QUICK = [100, 500, 1000, 5000, 10_000];

/** An amount in US dollars, which is what everything is counted in. */
function Amount({ id, label, value, onChange, quick }: { id: string; label: string; value: string; onChange: (v: string) => void; quick: { label: string; usd: number }[] }) {
  return (
    <div>
      <label htmlFor={id} className="field-label">{label}</label>
      <div className="relative">
        <span aria-hidden className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-slate-500 dark:text-slate-400">$</span>
        <input id={id} className="input tnum pl-8" inputMode="decimal" autoComplete="off" value={value} onChange={(e) => onChange(e.target.value.replace(/[^\d.]/g, ""))} />
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {quick.map((q) => (
          <button key={q.label} type="button" aria-pressed={Number(value) === q.usd} onClick={() => onChange(String(q.usd))}
            className={cx("min-h-10 rounded-full px-3.5 text-sm font-semibold", Number(value) === q.usd ? "bg-brand-600 text-white" : "bg-slate-200/70 text-slate-700 dark:bg-slate-800 dark:text-slate-200")}>{q.label}</button>
        ))}
      </div>
    </div>
  );
}

function BalanceModal({ account, onClose, onSaved }: { account: PracticeAccount; onClose: () => void; onSaved: (a: PracticeAccount) => void }) {
  const toast = useToast();
  const { amount } = useCurrency();
  const [value, setValue] = useState(String(account.start_usd));
  const [busy, setBusy] = useState(false);
  const usd = Number(value);
  const ok = value !== "" && usd >= account.limits.min && usd <= account.limits.max;
  const holding = account.open.length + account.unpriced;
  const started = account.finished > 0 || holding > 0;

  async function save() {
    setBusy(true);
    try {
      onSaved(await api.setPractice(usd));
      toast("success", `You now have ${amount(usd)} of practice money`);
      onClose();
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={started ? "Start again with a new balance" : "Set your practice balance"} onClose={onClose}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>Cancel</button><button type="button" className="btn-primary" disabled={!ok || busy} onClick={() => void save()}>{busy ? "Saving" : started ? "Start again" : "Set balance"}</button></>}>
      <Amount id="practice-balance" label="Practice money, in US dollars" value={value} onChange={setValue} quick={QUICK.map((n) => ({ label: `$${n.toLocaleString("en-US")}`, usd: n }))} />
      <p className={cx(value && !ok && "text-red-700 dark:text-red-300")}>From ${account.limits.min} to ${account.limits.max.toLocaleString("en-US")}. An amount close to what you would really use teaches you the most.</p>
      {holding > 0 && <p>{holding === 1 ? "Your open trade is" : `Your ${holding} open trades are`} sold now at the current price.</p>}
      {started && <p>Your profit starts from zero. Finished trades stay in your history and still count toward unlocking real money.</p>}
    </Modal>
  );
}

/** Buy one coin now with practice money, without waiting for a strategy. */
export function BuyModal({ token, onClose }: { token: Token; onClose: () => void }) {
  const toast = useToast();
  const { amount, fmt } = useCurrency();
  const { account, load } = usePractice(true);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const cash = account?.cash_usd ?? 0;
  const usd = Number(value);
  const ok = value !== "" && usd >= 5 && usd <= cash;
  const part = (f: number) => Math.floor(cash * f * 100) / 100;

  async function buy() {
    setBusy(true);
    try {
      const o = await api.execute(token.symbol, "LONG", token.chain ?? undefined, token.address, usd);
      if (tradeFailed(o)) toast("error", `Not bought: ${o.note ?? "please try again"}`);
      else {
        toast("success", `Bought ${amount(o.notional_usd)} of ${token.symbol} with practice money. See it under Trades.`);
        onClose();
      }
    } catch (e) {
      toast("error", (e as Error).message);
      void load();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`Buy ${token.symbol} with practice money`} onClose={onClose}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>Cancel</button><button type="button" className="btn-primary" disabled={!ok || busy} onClick={() => void buy()}>{busy ? "Buying" : "Buy now"}</button></>}>
      {!account ? <Skeleton className="h-24" /> : cash < 5 ? (
        <p>All your practice money is in open trades. Sell one under Trades, or change your balance on the Home page.</p>
      ) : (
        <>
          <p>The price is {fmt(token.price_usd)}. You have {amount(cash)} free.</p>
          <Amount id="buy-amount" label="How much, in US dollars" value={value} onChange={setValue} quick={[{ label: "10%", usd: part(0.1) }, { label: "25%", usd: part(0.25) }, { label: "50%", usd: part(0.5) }, { label: "All", usd: part(1) }].filter((q) => q.usd >= 5)} />
          {value !== "" && !ok && <p className="text-red-700 dark:text-red-300">{usd > cash ? "That is more than you have free." : "The smallest trade is $5."}</p>}
          <p>It is sold by itself if the price falls 5%, or after three days. You can sell it sooner under Trades.</p>
        </>
      )}
    </Modal>
  );
}

const Figure = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div><dt className="text-xs text-slate-500 dark:text-slate-400">{label}</dt><dd className="tnum mt-0.5 font-mono text-sm font-semibold">{children}</dd></div>
);

/** Home page: what the practice money is worth, whether Beast is trading it, and on which coins. */
export function PracticeCard({ account: a, onAccount, report, picks, onAutopilot }: {
  account: PracticeAccount | null;
  onAccount: (a: PracticeAccount) => void;
  report: StrategyReport | null;
  /** Coins the person picked. Null until known. */
  picks: number | null;
  onAutopilot: (on: boolean) => void;
}) {
  const toast = useToast();
  const { amount } = useCurrency();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);

  async function autopilot(on: boolean) {
    setBusy(true);
    try {
      await api.saveSettings({ autopilot: on });
      onAutopilot(on);
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const coins = picks === null || !report ? "Loading"
    : report.only_my_coins ? (picks ? `Only the ${picks === 1 ? "coin" : `${picks} coins`} you picked` : "None. Pick a coin to begin")
      : picks ? `Beast's own list, and ${picks} you picked` : "Beast's own list of large coins";

  return (
    <Card className="p-5">
      <div className="flex items-start justify-between gap-3">
        <p className="muted-caption">Practice balance</p>
        <button type="button" className="-my-2 min-h-10 shrink-0 text-sm font-semibold text-brand-700 disabled:opacity-50 dark:text-brand-300" disabled={!a} onClick={() => setEditing(true)}>Change balance</button>
      </div>
      {!a ? <Skeleton className="mt-2 h-24" /> : (
        <>
          <p className="tnum mt-1 font-mono text-3xl font-semibold">{amount(a.value_usd)}</p>
          <p className={cx("tnum mt-1 text-sm font-semibold", pnlTone(a.result_usd))}>
            {fmtSigned(a.result_usd, amount)} ({pct(a.result_pct)}) <span className="font-normal text-slate-500 dark:text-slate-400">since you started with {amount(a.start_usd)}</span>
          </p>
          <dl className="mt-4 grid grid-cols-3 gap-3">
            <Figure label="Free to use">{amount(a.cash_usd)}</Figure>
            <Figure label="Open trades"><span className={pnlTone(a.open_usd)}>{fmtSigned(a.open_usd, amount)}</span></Figure>
            <Figure label="Finished"><span className={pnlTone(a.finished_usd)}>{fmtSigned(a.finished_usd, amount)}</span></Figure>
          </dl>
          {a.unpriced > 0 && <p className="mt-3 text-xs text-amber-700 dark:text-amber-300">{a.unpriced === 1 ? "One open trade has" : `${a.unpriced} open trades have`} no price right now, so what you paid is shown instead.</p>}
        </>
      )}
      <div className="mt-4 border-t border-slate-200 pt-2 dark:border-slate-800">
        <Switch title="Let Beast trade it for me" checked={report?.autopilot === true} disabled={!report || busy} onChange={(on) => void autopilot(on)}
          hint={!report ? "Loading" : report.autopilot ? "On. It buys when a strategy sees a good moment, which can take a day or two." : "Off. Nothing new is bought unless you buy it yourself."} />
        <Link to={picks ? "/discover/following" : "/discover"} className="flex min-h-12 items-center justify-between gap-3 text-sm">
          <span><span className="font-semibold">Coins to trade</span><span className="mt-0.5 block text-xs text-slate-500 dark:text-slate-400">{coins}</span></span>
          <span className="flex shrink-0 items-center gap-1 font-semibold text-brand-700 dark:text-brand-300">Choose <ChevronRight size={16} /></span>
        </Link>
      </div>
      {editing && a && <BalanceModal account={a} onClose={() => setEditing(false)} onSaved={onAccount} />}
    </Card>
  );
}
