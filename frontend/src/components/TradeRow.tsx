import type { ReactNode } from "react";
import type { Order } from "../lib/api";
import { useCurrency } from "../lib/CurrencyContext";
import { strategyName } from "../lib/features";
import { fmtSigned, isOpen, tradeStatus } from "../lib/format";

const why = (o: Order) => (o.strategy ? strategyName(o.strategy) : o.source_id ? "From a tip" : "Your choice");

/** One trade, in words. */
export function TradeRow({ order: o, action, now, balance }: { order: Order; action?: ReactNode; /** The practice balance once this trade had finished. */ balance?: number; /** What it would make if sold now. */ now?: { price: number; pnl_usd: number; pnl_pct: number } }) {
  const { fmt, amount } = useCurrency();
  const done = o.status === "settled";
  // Two trades at once, so there is no single price to show.
  const arb = o.venue === "arb";
  const result = done ? { usd: Number(o.pnl_usd) || 0, pct: o.pnl_pct == null ? null : Number(o.pnl_pct) } : now ? { usd: now.pnl_usd, pct: now.pnl_pct } : null;
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-3">
      <div className="min-w-0 text-sm">
        <p className="font-semibold">
          {arb ? "Arbitrage on" : o.side === "SELL" ? "Sold" : "Bought"} {o.symbol} <span className="font-normal text-slate-500 dark:text-slate-400">for {amount(o.notional_usd)}, {o.mode === "live" ? <span className="font-semibold text-red-700 dark:text-red-300">real money</span> : "practice"}</span>
        </p>
        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
          {why(o)}, {new Date(o.created_at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}
          {isOpen(o) && o.stop_loss && o.take_profit ? `. Sells at ${fmt(Number(o.stop_loss))} or ${fmt(Number(o.take_profit))}` : ""}
        </p>
        {now && !arb && <p className="tnum mt-0.5 text-xs text-slate-500 dark:text-slate-400">Bought at {fmt(Number(o.filled_price))}, now {fmt(now.price)}</p>}
        {o.status !== "filled_paper" && o.status !== "filled_live" && !done && <p className="mt-0.5 text-xs text-amber-700 dark:text-amber-300">{tradeStatus(o.status)}{o.note ? `: ${o.note}` : ""}</p>}
        {arb && o.rationale && <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{o.rationale}</p>}
        {done && !arb && o.note?.startsWith("closed: ") && <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">Sold because {o.note.slice(8)}</p>}
        {done && o.note?.startsWith("sold: ") && <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">Sold because {o.note.slice(6)}</p>}
        {isOpen(o) && o.note?.startsWith("could not") && <p className="mt-0.5 text-xs text-amber-700 dark:text-amber-300">{o.note}</p>}
      </div>
      {result && (
        <p className={`tnum shrink-0 text-right font-mono text-sm font-semibold ${result.usd >= 0 ? "text-green-600 dark:text-bull" : "text-red-600 dark:text-bear"}`}>
          {fmtSigned(result.usd, amount)}
          {result.pct != null && <span className="block text-xs font-normal">{(result.pct * 100).toFixed(arb ? 2 : 1)}%</span>}
          {balance != null && <span className="mt-0.5 block text-xs font-normal text-slate-500 dark:text-slate-400">Balance {amount(balance)}</span>}
        </p>
      )}
      {action}
    </div>
  );
}
