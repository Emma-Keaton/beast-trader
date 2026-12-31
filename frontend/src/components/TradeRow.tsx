import type { ReactNode } from "react";
import type { Order } from "../lib/api";
import { useCurrency } from "../lib/CurrencyContext";
import { STRATEGY_NAMES } from "../lib/features";
import { fmtSigned, isOpen, tradeStatus } from "../lib/format";

const why = (o: Order) => (o.strategy ? (STRATEGY_NAMES[o.strategy] ?? "AI strategy") : o.source_id ? "From a tip" : "Your choice");

/** One trade, in words. */
export function TradeRow({ order: o, action }: { order: Order; action?: ReactNode }) {
  const { fmt, amount } = useCurrency();
  const done = o.status === "settled";
  const pnl = Number(o.pnl_usd) || 0;
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-3">
      <div className="min-w-0 text-sm">
        <p className="font-semibold">
          {o.side === "SELL" ? "Sold" : "Bought"} {o.symbol} <span className="font-normal text-slate-500 dark:text-slate-400">for {amount(o.notional_usd)}{o.mode === "live" ? ", real money" : ""}</span>
        </p>
        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
          {why(o)}, {new Date(o.created_at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}
          {isOpen(o) && o.stop_loss && o.take_profit ? `. Sells at ${fmt(Number(o.stop_loss))} or ${fmt(Number(o.take_profit))}` : ""}
        </p>
        {o.status !== "filled_paper" && o.status !== "filled_live" && !done && <p className="mt-0.5 text-xs text-amber-700 dark:text-amber-300">{tradeStatus(o.status)}{o.note ? `: ${o.note}` : ""}</p>}
        {done && o.note?.startsWith("closed: ") && <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">Sold because {o.note.slice(8)}</p>}
        {done && o.note?.startsWith("sold: ") && <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">Sold because {o.note.slice(6)}</p>}
        {isOpen(o) && o.note?.startsWith("could not") && <p className="mt-0.5 text-xs text-amber-700 dark:text-amber-300">{o.note}</p>}
      </div>
      {done && (
        <p className={`tnum shrink-0 text-right font-mono text-sm font-semibold ${pnl >= 0 ? "text-green-600 dark:text-bull" : "text-red-600 dark:text-bear"}`}>
          {fmtSigned(pnl, amount)}
          {o.pnl_pct != null && <span className="block text-xs font-normal">{(Number(o.pnl_pct) * 100).toFixed(1)}%</span>}
        </p>
      )}
      {action}
    </div>
  );
}
