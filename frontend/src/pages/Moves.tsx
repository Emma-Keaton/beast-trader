import { useEffect, useState } from "react";
import { api, type MoneyMovement } from "../lib/api";
import { useCurrency } from "../lib/CurrencyContext";
import { shortAddr } from "../lib/format";
import { PageHead } from "../components/Section";
import { Card, Empty, SkeletonRows, cx } from "../components/ui";

const KINDS = [
  { id: "", label: "Everything" },
  { id: "movers", label: "Rising and falling" },
  { id: "cex_trade", label: "Big trades" },
  { id: "whale_transfer", label: "Big transfers" },
  { id: "open_bets", label: "Futures bets" },
  { id: "cex_spike", label: "Busy on exchanges" },
  { id: "dex_spike", label: "Busy on-chain" },
] as const;

const SIDE_WORDS: Record<string, string> = {
  buy: "Buying",
  sell: "Selling",
  inflow: "To an exchange",
  outflow: "Off an exchange",
  transfer: "Between wallets",
  up: "Rising",
  down: "Falling",
};

const CHAIN_NAMES: Record<string, string> = { solana: "Solana", base: "Base", ethereum: "Ethereum", bsc: "BNB Chain", arbitrum: "Arbitrum", polygon: "Polygon", avalanche: "Avalanche" };

const EXCHANGES: Record<string, string> = { binance: "Binance", okx: "OKX", coinbase: "Coinbase", gate: "Gate.io" };

const caption = "text-xs text-slate-500 dark:text-slate-400";

function describe(m: MoneyMovement, fmt: (n: number) => string): string {
  const d = m.detail ?? {};
  if (m.kind === "whale_transfer") {
    const name = (label: unknown, addr: string | null) => (typeof label === "string" && label ? label : addr ? shortAddr(addr) : "unknown");
    return `${name(d.from_label, m.from_address)} → ${name(d.to_label, m.to_address)}`;
  }
  if (m.kind === "cex_move" || m.kind === "dex_move") return `${Number(d.price_change_pct) > 0 ? "Up" : "Down"} ${Math.abs(Number(d.price_change_pct))}% in ${d.hours === 1 ? "an hour" : "a day"}${typeof d.price === "number" ? `, now ${fmt(d.price)}` : ""}`;
  if (m.kind === "cex_trade") return `One order${EXCHANGES[m.source] ? ` on ${EXCHANGES[m.source]}` : ""}${typeof d.price === "number" ? ` at ${fmt(d.price)}` : ""}`;
  if (m.kind === "open_bets") return `Futures bets grew ${d.grew_pct}% in an hour`;
  const change = typeof d.price_change_pct === "number" ? `, price ${d.price_change_pct >= 0 ? "+" : ""}${d.price_change_pct}%` : "";
  return `${d.times_normal}× its usual five-minute volume${change}`;
}

/** Large trades and transfers across exchanges and blockchains. */
export default function Moves() {
  const { fmt, fmtCompact } = useCurrency();
  const [moves, setMoves] = useState<MoneyMovement[]>([]);
  const [kind, setKind] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [sources, setSources] = useState<Awaited<ReturnType<typeof api.marketSources>>>([]);

  useEffect(() => { void api.marketSources().then(setSources).catch(() => undefined); }, []);

  useEffect(() => {
    let current = true;
    const load = () =>
      api.movements(kind).then((m) => { if (current) { setMoves(m); setFailed(false); } }).catch(() => current && setFailed(true)).finally(() => current && setLoading(false));
    setLoading(true);
    void load();
    const t = setInterval(load, 20_000);
    return () => { current = false; clearInterval(t); };
  }, [kind]);

  return (
    <div className="animate-fade-up space-y-4">
      <PageHead id="moves" title="Big money" intro="Coins moving fast, and very large trades and transfers, on exchanges and every chain Beast trades on. They show what already happened, not what comes next." />
      {failed && <p role="alert" className="rounded-control bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">We can't reach the server right now. This page keeps trying by itself.</p>}
      <section>
        <div className="mb-3 -mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
          {KINDS.map((k) => (
            <button key={k.id} type="button" aria-pressed={kind === k.id} onClick={() => setKind(k.id)} className={cx("min-h-10 shrink-0 rounded-full px-4 text-sm font-medium", kind === k.id ? "bg-brand-600 text-white" : "bg-slate-200/70 text-slate-600 dark:bg-slate-800 dark:text-slate-300")}>
              {k.label}
            </button>
          ))}
        </div>
        {loading ? (
          <SkeletonRows n={3} h="h-12" />
        ) : moves.length === 0 ? (
          <Empty title="Nothing large lately" hint="Exchange trades from $100k, transfers from $1M, and unusual volume appear here." />
        ) : (
          <Card className="divide-y divide-slate-200 dark:divide-slate-800">
            {moves.slice(0, 50).map((m) => (
              <div key={m.id} className="px-4 py-3 text-sm">
                <p className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0 truncate">
                    <span className="font-semibold">{m.symbol}</span>{" "}
                    <span className={cx("text-xs", m.side === "buy" || m.side === "up" ? "text-green-600 dark:text-bull" : m.side === "sell" || m.side === "down" ? "text-red-600 dark:text-bear" : "text-slate-500 dark:text-slate-400")}>{SIDE_WORDS[m.side] ?? m.side}</span>
                    <span className="ml-1.5 text-xs text-slate-500 dark:text-slate-400">{m.chain === "cex" ? "on exchanges" : `on ${CHAIN_NAMES[m.chain] ?? m.chain}`}</span>
                  </span>
                  <span className="tnum shrink-0 font-mono font-semibold">{m.kind.endsWith("_move") ? `${Number(m.detail?.price_change_pct) > 0 ? "+" : ""}${m.detail?.price_change_pct}%` : fmtCompact(Number(m.amount_usd))}</span>
                </p>
                <p className={cx(caption, "mt-0.5 flex justify-between gap-3")}>
                  <span className="min-w-0">{describe(m, fmt)}</span>
                  <time className="shrink-0" dateTime={m.ts}>{new Date(m.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time>
                </p>
              </div>
            ))}
          </Card>
        )}
      </section>
      {sources.length > 0 && (
        <section>
          <h2 className="mb-2 font-display text-lg font-bold">Where this comes from</h2>
          <ul className="flex flex-wrap gap-2">
            {sources.map((s) => (
              <li key={s.id} className="flex items-center gap-2 rounded-full bg-slate-200/70 px-3 py-1.5 text-xs dark:bg-slate-800">
                <span aria-hidden className={cx("h-2 w-2 rounded-full", s.ok ? "bg-green-500" : "bg-amber-500")} />
                {s.name}{!s.ok && <span className="text-slate-500 dark:text-slate-400">{s.last ? "not answering" : "waiting"}</span>}
              </li>
            ))}
          </ul>
          <p className="muted-caption mt-2 text-xs">Beast also checks how the 100 largest coins are doing, with data from <a className="underline" href="https://www.coingecko.com" target="_blank" rel="noreferrer">CoinGecko</a>.</p>
        </section>
      )}
    </div>
  );
}
