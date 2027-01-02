import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { api, type Portfolio, type StrategyReport, type Token } from "../lib/api";
import { useCurrency } from "../lib/CurrencyContext";
import { fmtSigned, tradeFailed } from "../lib/format";
import { useAppState } from "../lib/state";
import { Modal } from "./Modal";
import { Switch } from "./Section";
import { useToast } from "./Toast";
import { Card, cx } from "./ui";

export const pnlTone = (n: number) => (n > 0.004 ? "text-green-600 dark:text-bull" : n < -0.004 ? "text-red-600 dark:text-bear" : "");
const Skeleton = ({ className }: { className: string }) => <div aria-hidden className={cx("animate-pulse rounded-control bg-slate-200 dark:bg-slate-800", className)} />;
const pct = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n * 100).toFixed(1)}%`;

/** Which money this is about. Red always means real. */
export const MoneyTag = ({ live }: { live: boolean }) => (
  <span className={cx("inline-flex shrink-0 items-center rounded-full px-2.5 py-1 text-xs font-semibold", live ? "bg-red-600 text-white" : "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-200")}>{live ? "Real money" : "Practice money"}</span>
);

/** What is held and what it is worth, for the money in use, refreshed while the page is open. */
export function usePortfolio() {
  const { mode } = useAppState();
  const [account, setAccount] = useState<Portfolio | null>(null);
  const load = useCallback(async () => {
    // The last figures stay on screen if one refresh fails.
    if (mode) await api.portfolio().then(setAccount).catch(() => {});
  }, [mode]);
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 20_000);
    return () => clearInterval(t);
  }, [load]);
  // Right after a switch, the other money's figures must not show.
  return { account: account?.mode === mode ? account : null, setAccount, load };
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

function BalanceModal({ account, onClose, onSaved }: { account: Portfolio; onClose: () => void; onSaved: (a: Portfolio) => void }) {
  const toast = useToast();
  const { amount } = useCurrency();
  const limits = account.limits ?? { min: 100, max: 100_000 };
  const [value, setValue] = useState(String(account.start_usd ?? 1000));
  const [busy, setBusy] = useState(false);
  const usd = Number(value);
  const ok = value !== "" && usd >= limits.min && usd <= limits.max;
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
      <p className={cx(value && !ok && "text-red-700 dark:text-red-300")}>From ${limits.min} to ${limits.max.toLocaleString("en-US")}. An amount close to what you would really use teaches you the most.</p>
      {holding > 0 && <p>{holding === 1 ? "Your open trade is" : `Your ${holding} open trades are`} sold now at the current price.</p>}
      {started && <p>Your profit starts from zero. Finished trades stay in your history and still count toward unlocking real money.</p>}
    </Modal>
  );
}

export type Buyable = Pick<Token, "symbol" | "chain" | "address" | "source" | "price_usd">;

/** Buy one coin now, without waiting for a strategy. The same steps for both kinds of money. */
export function BuyModal({ token, onClose }: { token: Buyable; onClose: () => void }) {
  const toast = useToast();
  const { amount, fmt } = useCurrency();
  const { account, load } = usePortfolio();
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const live = account?.mode === "live";
  const kind = live ? "real money" : "practice money";
  const most = account?.max_trade_usd[token.source === "dexscreener" ? "dex" : "cex"] ?? 0;
  const usd = Number(value);
  const ok = value !== "" && usd >= 5 && usd <= most;
  const part = (f: number) => Math.floor(most * f * 100) / 100;

  async function buy() {
    if (!account) return;
    setBusy(true);
    try {
      const o = await api.execute({ symbol: token.symbol, signal: "LONG", mode: account.mode, chain: token.chain ?? undefined, address: token.address, amount_usd: usd });
      if (tradeFailed(o)) toast("error", `Not bought: ${o.note ?? "please try again"}`);
      else {
        toast("success", o.status === "submitted_live" ? "Sent. Waiting for it to be confirmed." : `Bought ${amount(o.notional_usd)} of ${token.symbol} with ${kind}. See it under Trades.`);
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
    <Modal title={account ? `Buy ${token.symbol} with ${kind}` : `Buy ${token.symbol}`} onClose={onClose}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>Cancel</button><button type="button" className={live ? "inline-flex min-h-11 items-center justify-center rounded-full bg-red-600 px-6 text-sm font-semibold text-white transition hover:bg-red-700 disabled:opacity-50" : "btn-primary"} disabled={!ok || busy} onClick={() => void buy()}>{busy ? "Buying" : live ? "Buy with real money" : "Buy now"}</button></>}>
      {!account ? <Skeleton className="h-24" /> : (
        <>
          <MoneyTag live={live} />
          {!account.connected ? <p>Connect an exchange or set up your trading wallet under Account first.</p> : most < 5 ? (
            <p>{account.cash_usd !== null && account.cash_usd < 5 ? "You have no money free. " : "Your open trades already use all your trading rules allow. "}Sell something under Trades{live ? "." : ", or change your balance on the Home page."}</p>
          ) : (
            <>
              <p>{token.price_usd ? `The price is ${fmt(token.price_usd)}. ` : ""}{account.cash_usd !== null ? `You have ${amount(account.cash_usd)} free. ` : ""}This trade can use up to {amount(most)}, which your <Link to="/account/rules" className="font-semibold text-brand-700 underline dark:text-brand-300">trading rules</Link> set.</p>
              <Amount id="buy-amount" label="How much, in US dollars" value={value} onChange={setValue} quick={[{ label: "25%", usd: part(0.25) }, { label: "50%", usd: part(0.5) }, { label: "Most allowed", usd: part(1) }].filter((q) => q.usd >= 5)} />
              {value !== "" && !ok && <p className="text-red-700 dark:text-red-300">{usd > most ? "That is more than this trade can use." : "The smallest trade is $5."}</p>}
              <p>Beast sells it if the price falls 5%. Otherwise you keep it until you sell it under Trades.</p>
              {live && <p className="font-semibold text-red-700 dark:text-red-300">This places a real order with your own money. You can lose it, and it can't be undone.</p>}
            </>
          )}
        </>
      )}
    </Modal>
  );
}

const Figure = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div><dt className="text-xs text-slate-500 dark:text-slate-400">{label}</dt><dd className="tnum mt-0.5 whitespace-nowrap font-mono text-sm font-semibold">{children}</dd></div>
);

/** Home page: what the money in use is worth, whether Beast is trading it, and on which coins. */
export function MoneyCard({ live, account: a, onAccount, report, picks, onAutopilot }: {
  live: boolean;
  account: Portfolio | null;
  onAccount: (a: Portfolio) => void;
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
      : picks ? `What Beast finds, and ${picks} you picked` : "Whatever Beast finds across the market";

  return (
    <Card className={cx("p-5", live && "!border-red-600/70")}>
      <div className="flex items-center justify-between gap-3">
        <MoneyTag live={live} />
        {live
          ? <Link to="/account/rules" className="-my-2 flex min-h-10 shrink-0 items-center text-sm font-semibold text-brand-700 dark:text-brand-300">Trading rules</Link>
          : <button type="button" className="-my-2 min-h-10 shrink-0 text-sm font-semibold text-brand-700 disabled:opacity-50 dark:text-brand-300" disabled={!a} onClick={() => setEditing(true)}>Change balance</button>}
      </div>
      {!a ? <Skeleton className="mt-2 h-24" /> : (
        <>
          <p className="muted-caption mt-3">{a.value_usd === null ? "In open trades" : "Your balance"}</p>
          <p className="tnum font-mono text-3xl font-semibold">{amount(a.value_usd ?? a.in_trades_usd)}</p>
          <p className={cx("tnum mt-1 text-sm font-semibold", pnlTone(a.result_usd))}>
            {fmtSigned(a.result_usd, amount)} {a.result_pct !== null && `(${pct(a.result_pct)}) `}<span className="font-normal text-slate-500 dark:text-slate-400">{a.start_usd === null ? "from trades Beast placed for you" : `since you started with ${amount(a.start_usd)}`}</span>
          </p>
          <dl className="mt-4 flex flex-wrap justify-between gap-x-6 gap-y-3">
            <Figure label="Free to use">{a.cash_usd === null ? "Not known" : amount(a.cash_usd)}</Figure>
            <Figure label="Open trades"><span className={pnlTone(a.open_usd)}>{fmtSigned(a.open_usd, amount)}</span></Figure>
            <Figure label="Finished"><span className={pnlTone(a.finished_usd)}>{fmtSigned(a.finished_usd, amount)}</span></Figure>
          </dl>
          {live && a.cash_usd === null && <p className="mt-3 text-xs text-amber-700 dark:text-amber-300">{a.connected ? "We can't read your balance right now. Your trades are not affected." : <>Connect an exchange or a trading wallet under <Link to="/account" className="font-semibold underline">Account</Link> to begin.</>}</p>}
          {live && a.value_usd !== null && Boolean(a.unread?.length) && <p className="mt-3 text-xs text-amber-700 dark:text-amber-300">Without {a.unread!.join(", ")}, which could not be read just now.</p>}
          {a.unpriced > 0 && <p className="mt-3 text-xs text-amber-700 dark:text-amber-300">{a.unpriced === 1 ? "One open trade has" : `${a.unpriced} open trades have`} no price right now, so what you paid is shown instead.</p>}
        </>
      )}
      <div className="mt-4 border-t border-slate-200 pt-2 dark:border-slate-800">
        <Switch title="Let Beast trade for me" checked={report?.autopilot === true} disabled={!report || busy} onChange={(on) => void autopilot(on)}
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
