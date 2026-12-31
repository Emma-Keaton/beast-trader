import type { StrategyReport } from "../lib/api";
import { useCurrency } from "../lib/CurrencyContext";
import { fmtSigned } from "../lib/format";
import { Card } from "./ui";

function Goal({ label, value, of }: { label: string; value: number; of: number }) {
  const n = Math.min(value, of);
  return (
    <div>
      <div className="flex justify-between text-sm">
        <span>{label}</span>
        <span className="tnum text-slate-500 dark:text-slate-400">{n} of {of}</span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"><div className="h-full rounded-full bg-brand-500" style={{ width: `${(n / of) * 100}%` }} /></div>
    </div>
  );
}

/** How far this person's own practice is from unlocking real money. */
export function PracticeProgress({ practice: p }: { practice: StrategyReport["practice"] }) {
  const { amount } = useCurrency();
  return (
    <Card className="p-5">
      <h2 className="font-display font-bold">{p.proven ? "Your practice made a profit" : "Is the AI any good? It is proving it here"}</h2>
      <p className="muted-caption mt-1">
        {p.proven ? "Real money is unlocked. Past results don't guarantee future ones, so start small." : "These are trades the AI chose for you with practice money. Real money unlocks when all three are met."}
      </p>
      <div className="mt-4 space-y-3">
        <Goal label="Finished trades" value={p.trades} of={p.needed.minTrades} />
        <Goal label="Days of practice" value={p.days} of={p.needed.minDays} />
        <p className="flex justify-between text-sm">
          <span>Overall profit</span>
          <span className={`tnum font-semibold ${p.profit_usd > 0 ? "text-green-600 dark:text-bull" : p.profit_usd < 0 ? "text-red-600 dark:text-bear" : ""}`}>{p.trades ? fmtSigned(p.profit_usd, amount) : "No results yet"}</span>
        </p>
      </div>
    </Card>
  );
}
