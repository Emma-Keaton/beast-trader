import { useEffect, useState, type ReactNode } from "react";
import { api, type NewCoins as List, type Token } from "../lib/api";
import { Empty, SkeletonRows, cx } from "./ui";

const CHAINS = [["solana", "Solana"], ["base", "Base"], ["ethereum", "Ethereum"], ["bsc", "BNB Chain"], ["arbitrum", "Arbitrum"], ["polygon", "Polygon"], ["avalanche", "Avalanche"]] as const;
const FIRST = 8;

/** Coins that started trading in the last two weeks, on any chain. */
export function NewCoins({ grid }: { grid: (coins: Token[]) => ReactNode }) {
  const [list, setList] = useState<List | "failed" | null>(null);
  const [chain, setChain] = useState("all");
  const [all, setAll] = useState(false);

  useEffect(() => {
    let left = false;
    const load = () => api.newCoins().then((r) => !left && setList(r)).catch(() => !left && setList((old) => old ?? "failed"));
    void load();
    const t = setInterval(load, 5 * 60_000);
    return () => {
      left = true;
      clearInterval(t);
    };
  }, []);

  const coins = list && list !== "failed" ? list.coins.filter((c) => chain === "all" || c.chain === chain) : [];
  const count = (id: string) => (list && list !== "failed" ? list.coins.filter((c) => c.chain === id).length : 0);

  return (
    <section className="mb-8" aria-labelledby="new-coins">
      <h2 id="new-coins" className="font-display text-lg font-bold">New coins</h2>
      <p className="muted-caption mb-3 mt-1 text-xs">
        Started trading in the last two weeks. Beast looks at these too, and only buys when a strategy agrees. Most new coins lose nearly all their value, so use small amounts.
      </p>
      {!list ? <SkeletonRows /> : list === "failed" ? (
        <Empty title="We can't load new coins right now" hint="Please try again in a minute." />
      ) : (
        <>
          <div role="group" aria-label="Chain" className="mb-3 flex gap-2 overflow-x-auto pb-1">
            {[["all", "All chains"] as const, ...CHAINS].map(([id, label]) => (
              <button key={id} type="button" aria-pressed={chain === id} onClick={() => { setChain(id); setAll(false); }}
                className={cx("min-h-10 shrink-0 rounded-full px-4 text-sm font-semibold transition", chain === id ? "bg-brand-600 text-white" : "bg-slate-200/70 text-slate-600 dark:bg-slate-800 dark:text-slate-300")}>
                {label}{id !== "all" && count(id) > 0 && <span className="tnum ml-1.5 opacity-70">{count(id)}</span>}
              </button>
            ))}
          </div>
          {coins.length ? grid(all ? coins : coins.slice(0, FIRST)) : (
            <p className="muted-caption text-sm">{list.at ? "No new coin here passes our checks right now." : "Beast is looking for new coins. Check back in a few minutes."}</p>
          )}
          {!all && coins.length > FIRST && <button type="button" className="btn-secondary mt-3" onClick={() => setAll(true)}>Show all {coins.length}</button>}
          {list.unsafe > 0 && <p className="muted-caption mt-3 text-xs">{list.unsafe} more {list.unsafe === 1 ? "was" : "were"} left out for failing the safety check.</p>}
        </>
      )}
    </section>
  );
}
