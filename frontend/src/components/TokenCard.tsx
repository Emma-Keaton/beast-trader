import { useState } from "react";
import { Check, Plus } from "lucide-react";
import { api, type Period, type Token } from "../lib/api";
import { useCurrency } from "../lib/CurrencyContext";
import { useAppState } from "../lib/state";
import { BuyModal } from "./Money";
import { useToast } from "./Toast";
import { Card, ChainBadge, CoinLogo, DeltaPill, StarButton, cx } from "./ui";

function ageOf(born: string) {
  const hours = Math.max(1, Math.floor((Date.now() - Date.parse(born)) / 3600_000));
  const [n, unit] = hours < 24 ? [hours, "hour"] : [Math.floor(hours / 24), "day"];
  return `${n} ${unit}${n === 1 ? "" : "s"} old`;
}

// Card hover lives in css; kept here to avoid duplicate class strings
export function TokenCard({
  token,
  starred,
  onStar,
  picked,
  onPick,
  period = "24h",
}: {
  token: Token;
  starred: boolean;
  onStar: (t: Token, starred: boolean) => void;
  /** The AI may trade this coin. */
  picked: boolean;
  onPick: (t: Token, picked: boolean) => void;
  period?: Period;
}) {
  const [busy, setBusy] = useState(false);
  const [buying, setBuying] = useState(false);
  const { mode } = useAppState();
  const toast = useToast();
  const { fmt, fmtCompact } = useCurrency();

  async function pick() {
    setBusy(true);
    try {
      await api.pick(token, !picked);
      toast(picked ? "info" : "success", picked ? `Beast won't pick ${token.symbol} for you any more` : `Beast may now trade ${token.symbol}. It buys when a strategy sees a good moment.`);
      onPick(token, !picked);
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="flex flex-col p-4">
      <div className="flex-1">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <CoinLogo symbol={token.symbol} chain={token.chain} icon={token.icon} />
            <div className="min-w-0">
              <p className="truncate font-display text-base font-bold">{token.symbol}</p>
              <p className="truncate text-xs text-slate-500 dark:text-slate-400">{token.name || "—"}</p>
            </div>
          </div>
          <StarButton
            starred={starred}
            onToggle={async () => {
              try {
                if (starred) {
                  await api.unstar(token.symbol, token.chain ?? undefined);
                  toast("info", `Stopped following ${token.symbol}`);
                } else {
                  await api.star(token);
                  toast("success", `Beast is now watching ${token.symbol}`);
                }
                onStar(token, !starred);
              } catch (e) {
                toast("error", (e as Error).message);
              }
            }}
          />
        </div>
        <p className="tnum mt-3 font-mono text-lg font-semibold">
          {fmt(token.price_usd)}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <DeltaPill value={period === "7d" ? token.change_7d : token.change_24h} />
          <ChainBadge chain={token.chain} source={token.source} home={token.home_chain} />
          {token.born_at && <span className="chip bg-amber-500/15 text-amber-800 dark:text-amber-300">{ageOf(token.born_at)}</span>}
          {token.liquidity_usd != null && (
            <span className="chip bg-slate-500/10 text-slate-500 dark:text-slate-400">
              {fmtCompact(token.liquidity_usd)} to trade with
            </span>
          )}
        </div>
      </div>
      <button
        type="button"
        aria-pressed={picked}
        disabled={busy}
        onClick={() => void pick()}
        className={cx("mt-3 inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-full px-2 text-xs font-semibold transition active:scale-[0.98] disabled:opacity-50", picked ? "bg-green-600/15 text-green-700 dark:text-green-300" : "bg-brand-500/10 text-brand-700 hover:bg-brand-500/20 dark:text-brand-300")}
      >
        {picked ? <><Check size={14} /> Beast may trade it</> : <><Plus size={14} /> Let Beast trade it</>}
      </button>
      {mode && <button type="button" className={cx("mt-2 min-h-10 w-full rounded-full border px-2 text-xs font-semibold transition", mode === "live" ? "border-red-600/70 text-red-700 hover:bg-red-600/10 dark:text-red-300" : "border-slate-300 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800")} onClick={() => setBuying(true)}>{mode === "live" ? "Buy, real money" : "Buy now"}</button>}
      {buying && <BuyModal token={token} onClose={() => setBuying(false)} />}
    </Card>
  );
}
