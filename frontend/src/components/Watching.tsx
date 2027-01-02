import { useEffect, useState } from "react";
import { Radar } from "lucide-react";
import { api, type Watching } from "../lib/api";
import { Card, chainName } from "./ui";

const time = (at: string) => new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
const sure = (x: number) => `${Math.round(x * 100)}%`;

/** How much of the market the AI is looking at, and which coins come closest to a purchase. */
export function WatchingNow() {
  const [w, setW] = useState<Watching | null>(null);
  useEffect(() => {
    const load = () => api.watching().then(setW).catch(() => {});
    void load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, []);
  const { listed, onchain } = w ?? {};
  if (!listed && !onchain) return null;
  const near = [...(listed?.closest ?? []), ...(onchain?.closest ?? [])].sort((a, b) => b.score - b.needs - (a.score - a.needs)).slice(0, 3);
  const parts = [listed && `${listed.coins} coins on exchanges`, onchain && `${onchain.coins} on ${onchain.chains} ${onchain.chains === 1 ? "chain" : "chains"}`].filter(Boolean);
  return (
    <Card className="mb-8 p-5">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold"><Radar className="h-5 w-5 text-brand-500" aria-hidden /> Beast is watching</h2>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{parts.join(" and ")}. Last look at {time((onchain ?? listed)!.at)}.</p>
      {near.length > 0 && (
        <>
          <h3 className="mt-4 text-sm font-semibold">Closest to a purchase</h3>
          <ul className="mt-1 divide-y divide-slate-200 dark:divide-slate-800">
            {near.map((c) => (
              <li key={`${c.chain}:${c.symbol}`} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span><span className="font-semibold">{c.symbol}</span> <span className="text-slate-500 dark:text-slate-400">{c.chain === "cex" ? "on exchanges" : `on ${chainName(c.chain)}`}</span></span>
                <span className="tnum text-right text-slate-500 dark:text-slate-400">{sure(c.score)} sure, {c.score >= c.needs ? "enough to buy" : `needs ${sure(c.needs)}`}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="muted-caption mt-3 text-xs">It buys only when a strategy agrees, big traders are not selling, and the coin passes the safety checks.</p>
    </Card>
  );
}
