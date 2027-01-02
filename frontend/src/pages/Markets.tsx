import { useCallback, useEffect, useRef, useState } from "react";
import { Compass, Search, TrendingUp, X } from "lucide-react";
import { api, type Performers, type Period, type Token, type WatchlistItem } from "../lib/api";
import { TokenCard } from "../components/TokenCard";
import { WatchingNow } from "../components/Watching";
import { NewCoins } from "../components/NewCoins";
import { PageHead } from "../components/Section";
import { Empty, SkeletonRows, cx } from "../components/ui";

export default function Markets() {
  const [trending, setTrending] = useState<Token[]>([]);
  const [period, setPeriod] = useState<Period>("24h");
  const [top, setTop] = useState<Partial<Record<Period, Performers | "failed">>>({});
  /** Coins in the user's list. True when the AI may trade them. */
  const [mine, setMine] = useState<Map<string, boolean>>(new Map());
  const [loading, setLoading] = useState(true);

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Token[]>([]);
  const [searching, setSearching] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();

  const syncWatched = useCallback(async () => {
    try {
      const w: WatchlistItem[] = await api.watchlist();
      // Identity is chain + symbol: the same ticker can exist on several
      // chains, and starring one must not light up all of them.
      setMine(new Map(w.map((x) => [`${x.chain ?? ""}:${x.symbol}`, Boolean(x.trade)])));
    } catch {
      /* backend offline */
    }
  }, []);

  useEffect(() => {
    Promise.all([api.trending().catch(() => []), syncWatched()])
      .then(([t]) => setTrending(Array.isArray(t) ? t : []))
      .finally(() => setLoading(false));
  }, [syncWatched]);

  useEffect(() => {
    let left = false;
    api.performers(period).then((r) => !left && setTop((all) => ({ ...all, [period]: r }))).catch(() => !left && setTop((all) => ({ ...all, [period]: all[period] ?? "failed" })));
    return () => {
      left = true;
    };
  }, [period]);

  // Debounced search (350ms)
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (!query.trim()) {
      setResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    timer.current = setTimeout(async () => {
      try {
        setResults(await api.search(query.trim()));
      } catch {
        setResults([]);
      } finally {
        setSearching(false);
      }
    }, 350);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [query]);

  const onStar = async (token: Token, nowStarred: boolean) => {
    const key = `${token.chain ?? ""}:${token.symbol}`;
    setMine((prev) => {
      const next = new Map(prev);
      if (nowStarred) next.set(key, false);
      else next.delete(key);
      return next;
    });
  };
  const onPick = (token: Token, on: boolean) => setMine((prev) => new Map(prev).set(`${token.chain ?? ""}:${token.symbol}`, on));

  const grid = (coins: Token[], over: Period = "24h") => (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {coins.map((t) => {
        const key = `${t.chain ?? ""}:${t.symbol}`;
        return <TokenCard key={`${t.chain ?? "x"}:${t.address ?? t.symbol}`} token={t} period={over} starred={mine.has(key)} onStar={onStar} picked={mine.get(key) === true} onPick={onPick} />;
      })}
    </div>
  );
  const shown = top[period];

  return (
    <div className="animate-fade-up space-y-6">
      <PageHead id="coins" title="Find coins" intro="Pick the coins you want Beast to trade. A star only adds a coin to your list." />

      {/* Search */}
      <div className="relative">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          className="input pl-10 pr-10"
          placeholder="Search BTC, SOL, JUP, PEPE…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Search tokens"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery("")}
            aria-label="Clear search"
            className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
          >
            <X size={16} />
          </button>
        )}
      </div>

      {/* Results / trending */}
      <section>
        {query.trim() ? (
          <>
            <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-600 dark:text-slate-300">
              <Compass className="h-4 w-4 text-brand-500" />
              {searching ? "Searching…" : `${results.length} result${results.length === 1 ? "" : "s"}`}
            </h2>
            {searching ? (
              <SkeletonRows />
            ) : results.length === 0 ? (
              <Empty title="No coins found" hint="Try a ticker like SOL, or part of a name like bonk." />
            ) : (
              grid(results)
            )}
          </>
        ) : (
          <>
            <WatchingNow />
            <section className="mb-8">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-lg font-bold">Top performers</h2>
                <div role="group" aria-label="Period" className="flex gap-1 rounded-full bg-slate-200/70 p-1 dark:bg-slate-900">
                  {([["24h", "24 hours"], ["7d", "7 days"]] as const).map(([id, label]) => (
                    <button key={id} type="button" aria-pressed={period === id} onClick={() => setPeriod(id)}
                      className={cx("min-h-10 rounded-full px-4 text-sm font-semibold transition", period === id ? "bg-white text-slate-900 shadow-card dark:bg-slate-700 dark:text-white" : "text-slate-600 dark:text-slate-400")}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              {!shown ? <SkeletonRows /> : shown === "failed" ? (
                <Empty title="We can't load the top performers right now" hint="Please try again in a minute." />
              ) : (
                <div className="space-y-5">
                  <p className="muted-caption text-xs">Only coins Beast is able to trade are listed. A coin that rose a lot can fall just as fast.</p>
                  <div>
                    <h3 className="mb-2 text-sm font-semibold text-slate-600 dark:text-slate-300">On exchanges</h3>
                    {shown.exchange.length ? grid(shown.exchange, period) : <p className="muted-caption text-sm">{period === "7d" ? "No weekly figures right now." : "No coin is up right now."}</p>}
                  </div>
                  <div>
                    <h3 className="mb-2 text-sm font-semibold text-slate-600 dark:text-slate-300">On-chain</h3>
                    {period === "7d" ? <p className="muted-caption text-sm">On-chain coins have no 7-day figure. See them under 24 hours.</p> : shown.onchain.length ? grid(shown.onchain) : <p className="muted-caption text-sm">No on-chain coin with enough money in its pool is up right now.</p>}
                  </div>
                </div>
              )}
            </section>

            <NewCoins grid={(coins) => grid(coins)} />

            <section>
              <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-600 dark:text-slate-300">
                <TrendingUp className="h-4 w-4 text-brand-500" /> Popular right now
              </h2>
              {loading ? (
                <SkeletonRows />
              ) : trending.length === 0 ? (
                <Empty
                  title="We can't load prices right now"
                  hint="Check your connection and try again in a moment."
                />
              ) : (
                grid(trending)
              )}
            </section>
          </>
        )}
      </section>
    </div>
  );
}
