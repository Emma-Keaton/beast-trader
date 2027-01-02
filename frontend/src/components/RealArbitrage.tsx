import { Link } from "react-router-dom";
import type { ArbitrageChoice } from "../lib/api";

/** One line on where real-money price gaps stand. Everything else is on its own page. */
export function RealArbitrage({ r }: { r: ArbitrageChoice | undefined }) {
  return (
    <div>
      <p className="text-sm font-semibold">Price gaps between exchanges</p>
      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
        {r?.stopped && !r.on ? `It stopped itself: ${r.stopped.reason}.` : r?.open && r.on ? "On, with real money." : r?.open ? "Uses practice money until you tap Start." : "Practising for now. We'll message you when it's ready."}
      </p>
      <Link to="/account/arbitrage" className="inline-flex min-h-10 items-center text-sm font-semibold text-brand-700 dark:text-brand-300">{r?.stopped && !r.on ? "See what happened" : "Open"}</Link>
    </div>
  );
}
