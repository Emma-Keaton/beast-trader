import { useState } from "react";
import { Link } from "react-router-dom";
import type { ArbitrageChoice } from "../lib/api";
import { Switch } from "./Section";
import { ConfirmModal } from "./ui";

/** Arbitrage with real money. Closed for everyone until the admin opens it. */
export function RealArbitrage({ r, busy, onChange, setup = false }: { r: ArbitrageChoice | undefined; busy: boolean; onChange: (on: boolean) => Promise<void>; /** Already on the set-up page. */ setup?: boolean }) {
  const [asking, setAsking] = useState(false);
  const note = "text-xs text-slate-500 dark:text-slate-400";
  const guide = !setup && <Link to="/account/arbitrage" className="inline-flex min-h-10 items-center text-sm font-semibold text-brand-700 dark:text-brand-300">Set it up step by step</Link>;
  if (!r?.open) return <div><p className={note}>Arbitrage uses practice money. Real-money arbitrage is not open in this app yet.</p>{guide}</div>;
  return (
    <div>
      <Switch title="Real-money arbitrage" checked={r.on} disabled={busy || (!r.on && !r.live)} onChange={(on) => (on ? setAsking(true) : void onChange(false))}
        hint={r.on ? "On. It trades real price gaps once that strategy is proven." : r.live ? "Off. It uses practice money." : "Needs Real money and Trade by itself first. Both are in Trading rules."} />
      {r.stopped && !r.on && <p role="alert" className="mt-2 rounded-control bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">It stopped itself: {r.stopped.reason}. Check your exchanges before you switch it on again.</p>}
      {guide}
      <ConfirmModal open={asking} title="Use real money for arbitrage?" destructive busy={busy} confirmLabel="Yes, use real money" cancelLabel="Not now" onCancel={() => setAsking(false)}
        onConfirm={() => void onChange(true).then(() => setAsking(false))}
        body={
          <>
            <p>Beast will buy a coin on one exchange and sell the same amount on another at the same moment. For this it needs:</p>
            <ul className="list-disc space-y-1 pl-5">
              <li>two connected exchanges</li>
              <li>USDT on the one that buys</li>
              <li>the coin itself on the one that sells. <strong>Beast sells coins you already hold there</strong> and buys the same amount on the other</li>
            </ul>
            <p>If only one side goes through, Beast trades the difference back, which can cost money. If that fails, it stops and tells you.</p>
          </>
        } />
    </div>
  );
}
