import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronDown, RefreshCw } from "lucide-react";
import { api, type FundSource, type Funds } from "../lib/api";
import { useCurrency } from "../lib/CurrencyContext";
import { shortAddr } from "../lib/format";
import { Card, cx } from "./ui";

const GROUPS = [
  { kind: "exchange", title: "Exchanges" },
  { kind: "wallet", title: "Trading wallet" },
  { kind: "linked", title: "Your own wallets" },
] as const;

const count = (n: number) => n.toLocaleString("en-US", n >= 1 ? { maximumFractionDigits: 4 } : { maximumSignificantDigits: 4 });
const SMALL = 1;

function Source({ s }: { s: FundSource }) {
  const { amount } = useCurrency();
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  // Exchanges often hold crumbs of many coins. They still count in the total.
  const big = s.assets.filter((a) => a.value_usd === null || a.value_usd >= SMALL);
  const shown = all ? s.assets : big;
  const hidden = s.assets.length - shown.length;
  return (
    <li>
      <button type="button" aria-expanded={open} disabled={!s.ok} onClick={() => setOpen(!open)} className="flex min-h-12 w-full items-center gap-3 py-2 text-left">
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{s.label}</span>
          {s.address && <span className="block font-mono text-xs text-slate-500 dark:text-slate-400">{shortAddr(s.address)}</span>}
        </span>
        {s.ok ? <span className="tnum font-mono font-semibold">{amount(s.total_usd ?? 0)}</span> : <span className="text-xs text-amber-700 dark:text-amber-300">Could not be read</span>}
        {s.ok && <ChevronDown size={16} className={cx("shrink-0 text-slate-400 transition-transform", open && "rotate-180")} />}
      </button>
      {open && s.ok && (
        <div className="mb-3 rounded-control bg-slate-100 px-3 py-2 dark:bg-slate-800/60">
          {s.assets.length === 0 ? <p className="text-xs text-slate-500 dark:text-slate-400">Nothing here yet.</p> : (
            <ul className="space-y-1.5">
              {shown.map((a) => (
                <li key={a.symbol} className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0"><span className="font-semibold">{a.symbol}</span> <span className="tnum font-mono text-xs text-slate-500 dark:text-slate-400">{count(a.amount)}</span></span>
                  <span className="tnum font-mono text-xs">{a.value_usd === null ? "No price" : amount(a.value_usd)}</span>
                </li>
              ))}
            </ul>
          )}
          {hidden > 0 && <button type="button" className="min-h-10 text-xs font-semibold text-brand-700 dark:text-brand-300" onClick={() => setAll(true)}>Show {hidden} small {hidden === 1 ? "amount" : "amounts"}</button>}
          <p className="mt-2 border-t border-slate-200 pt-2 text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
            Free for Beast to trade with: {amount(s.free_usd ?? 0)}{s.kind === "linked" && s.allowed_usd != null ? `. You allowed ${amount(s.allowed_usd)} from this wallet.` : ""}
          </p>
        </div>
      )}
    </li>
  );
}

/** One total over every connected exchange and wallet, which opens to show each of them. Real money only. */
export function FundsCard({ hideEmpty = false }: { hideEmpty?: boolean }) {
  const { amount } = useCurrency();
  const [funds, setFunds] = useState<Funds | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (fresh = false) => {
    setBusy(true);
    await api.funds(fresh).then((f) => { setFunds(f); setFailed(false); }).catch(() => setFailed(true));
    setBusy(false);
  }, []);
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 60_000);
    return () => clearInterval(t);
  }, [load]);

  if (!funds) {
    if (hideEmpty) return null;
    return <Card className="p-4 text-sm"><p className="muted-caption">{failed ? "Your accounts can't be read right now. This keeps trying by itself." : "Adding up your accounts"}</p></Card>;
  }
  if (!funds.connected) {
    if (hideEmpty) return null;
    return <Card className="p-4 text-sm"><p className="font-semibold">No real accounts connected</p><p className="muted-caption mt-1">Once you connect an exchange or a wallet, everything you own there is added up here.</p></Card>;
  }
  const n = funds.sources.length;
  return (
    <Card className="p-4 text-sm">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center gap-3 text-left">
        <span className="min-w-0 flex-1">
          <span className="block text-xs text-slate-500 dark:text-slate-400">All your real accounts</span>
          <span className="tnum block font-mono text-xl font-semibold">{funds.total_usd === null ? "Not known" : amount(funds.total_usd)}</span>
          <span className="block text-xs text-slate-500 dark:text-slate-400">{n === 1 ? "1 place" : `${n} places`}{funds.free_usd !== null ? `, ${amount(funds.free_usd)} free to trade with` : ""}</span>
        </span>
        <ChevronDown size={20} className={cx("shrink-0 text-slate-400 transition-transform", open && "rotate-180")} aria-label={open ? "Hide the details" : "Show the details"} />
      </button>
      {funds.unread.length > 0 && <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">Not in this total, because it could not be read: {funds.unread.join(", ")}. If it stays this way, check its key under <Link to="/account/exchanges" className="font-semibold underline">Exchanges</Link>.</p>}
      {open && (
        <div className="mt-3 space-y-4 border-t border-slate-200 pt-3 dark:border-slate-800">
          {GROUPS.map((g) => {
            const rows = funds.sources.filter((s) => s.kind === g.kind);
            return rows.length > 0 && (
              <section key={g.kind}>
                <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">{g.title}</h3>
                <ul className="divide-y divide-slate-200 dark:divide-slate-800">{rows.map((s) => <Source key={s.id} s={s} />)}</ul>
              </section>
            );
          })}
          <button type="button" className="btn-secondary !px-4 !py-2 text-xs" disabled={busy} onClick={() => void load(true)}><RefreshCw size={14} className={busy ? "animate-spin" : ""} /> Refresh</button>
        </div>
      )}
    </Card>
  );
}
