import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useToast } from "../components/Toast";
import { Help } from "../components/Guide";
import { MoneyTag } from "../components/Money";
import { PageHead } from "../components/Section";
import { Card, ConfirmModal, Empty, SkeletonRows, cx } from "../components/ui";
import { api, type Proposal, type WalletView } from "../lib/api";
import { fmtUsd } from "../lib/format";
import { useAppState } from "../lib/state";
import { notifyNewProposals, permissionState, requestPermission } from "../lib/notify";

const verb = (p: Proposal) => (p.side === "BUY" ? "Buy" : "Sell");

/** Trades the app wants to make in confirm-each-trade mode. Nothing here happens without a tap. */
export default function ProposalsPage() {
  const toast = useToast();
  const { refresh } = useAppState();
  const [rows, setRows] = useState<Proposal[] | null>(null);
  const [mode, setMode] = useState("");
  const [asks, setAsks] = useState(true);
  const [wallet, setWallet] = useState<WalletView | null>(null);
  const [ask, setAsk] = useState<{ kind: "confirm" | "decline"; p: Proposal } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notif, setNotif] = useState(permissionState());

  const load = useCallback(() => {
    api.proposals().then((r) => {
      setRows(r.proposals ?? []);
      setMode(r.mode ?? "");
      setAsks(r.asks);
      notifyNewProposals(r.proposals ?? []);
    }).catch(() => setRows((old) => old ?? []));
  }, []);
  useEffect(() => {
    load();
    api.wallet().then(setWallet).catch(() => {});
    // Suggestions last 15 minutes, so the list must not go stale on screen.
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [load]);

  async function decide() {
    if (!ask) return;
    setBusy(true);
    try {
      if (ask.kind === "decline") {
        await api.declineProposal(ask.p.id);
        toast("success", "Declined");
      } else {
        const { order } = await api.confirmProposal(ask.p.id);
        if (order.status === "submitted_live") toast("info", "Sent. Waiting for the network to confirm it.");
        else toast("success", `${ask.p.side === "BUY" ? "Bought" : "Sold"} ${ask.p.symbol}`);
      }
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setBusy(false);
      setAsk(null);
      load();
      void refresh();
    }
  }

  if (rows === null) return <SkeletonRows n={3} />;
  const onChain = (p: Proposal) => Boolean(p.token_mint);
  const chainName = (key: string | null) => wallet?.chains.find((c) => c.key === key)?.label ?? key ?? "";

  return (
    <div className="animate-fade-up space-y-5">
      <PageHead id="confirm" title="To confirm" intro={mode} />

      {notif === "default" && rows.length > 0 && (
        <button type="button" className="btn-secondary" onClick={async () => setNotif(await requestPermission())}>Notify me when a trade is ready</button>
      )}

      {rows.length === 0 ? (
        <Empty
          title="Nothing to confirm"
          hint={!asks ? "Beast places trades by itself. To be asked first, change who decides under Account, Trading rules." : "The app only suggests a trade when it looks worth more than it costs, so quiet spells are normal."}
        />
      ) : (
        <ul className="space-y-3">
          {rows.map((p) => {
            const r = p.rationale;
            const thin = r.edge_after_cost != null && r.edge_after_cost < 0.005;
            const needsWallet = p.mode === "live" && onChain(p) && wallet && !wallet.connected;
            return (
              <li key={p.id}>
                <Card className="p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="flex flex-wrap items-center gap-2 font-display text-lg font-bold">{verb(p)} {p.symbol} <MoneyTag live={p.mode === "live"} /></p>
                      <p className="muted-caption">
                        {p.notional_usd != null ? `$${fmtUsd(Number(p.notional_usd))} at about $${fmtUsd(Number(p.limit_price))}` : ""} {onChain(p) ? `on ${chainName(p.chain)}` : p.mode === "live" ? "on your exchange" : "at the exchange price"}
                      </p>
                    </div>
                    <span className="muted-caption shrink-0 text-xs">Until {new Date(p.expires_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
                  </div>
                  <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-xs">
                    {r.confidence != null && <Stat label="How sure" value={`${Math.round(r.confidence * 100)}%`} />}
                    {r.expected_move != null && <Stat label="Expected move" value={`${(r.expected_move * 100).toFixed(1)}%`} />}
                    {r.round_trip_cost_bps != null && <Stat label="Cost to buy and sell" value={`${(r.round_trip_cost_bps / 100).toFixed(2)}%`} />}
                    {r.edge_after_cost != null && <Stat label="Left after costs" value={`${(r.edge_after_cost * 100).toFixed(1)}%`} warn={thin} />}
                  </dl>
                  {onChain(p) && p.token_mint && <p className="mt-2 break-all font-mono text-[11px] text-slate-500 dark:text-slate-400">Coin address: {p.token_mint}</p>}
                  {thin && <p className="mt-2 text-xs text-alpha">This barely covers its own costs. Declining is reasonable.</p>}
                  {p.note && <p className="mt-2 text-xs text-alpha">Not placed last time: {p.note}</p>}
                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    {needsWallet ? (
                      <Link to="/account/wallet" className="btn-primary">Set up my trading wallet</Link>
                    ) : (
                      <button type="button" className="btn-primary" disabled={busy} onClick={() => setAsk({ kind: "confirm", p })}>Confirm</button>
                    )}
                    <button type="button" className="btn-secondary" disabled={busy} onClick={() => setAsk({ kind: "decline", p })}>Decline</button>
                    {needsWallet && <Help topic="wallet" />}
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      )}

      <ConfirmModal
        open={Boolean(ask)}
        title={ask ? (ask.kind === "confirm" ? `${verb(ask.p)} ${ask.p.symbol} with ${ask.p.mode === "live" ? "real" : "practice"} money?` : `Decline ${ask.p.symbol}?`) : ""}
        body={
          ask?.kind === "confirm" ? (
            <>
              {ask.p.mode === "live" ? (
                <p>{verb(ask.p)} {ask.p.notional_usd != null && `$${fmtUsd(Number(ask.p.notional_usd))} of `}{ask.p.symbol} {onChain(ask.p) ? `from your trading wallet on ${chainName(ask.p.chain)}` : "on your exchange"}. You can lose this money.</p>
              ) : <p>This uses {ask.p.notional_usd != null ? `$${fmtUsd(Number(ask.p.notional_usd))} of ` : ""}your practice money. No real order is sent.</p>}
              <p>The app checks the price again first and stops if it has moved more than 2%. It can take a minute.</p>
            </>
          ) : (
            <p>Nothing is bought or sold.</p>
          )
        }
        confirmLabel={ask?.kind === "confirm" ? verb(ask.p) : "Decline"}
        cancelLabel="Go back"
        busy={busy}
        onCancel={() => setAsk(null)}
        onConfirm={() => void decide()}
      />
    </div>
  );
}

function Stat({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div>
      <dt className="text-slate-500 dark:text-slate-400">{label}</dt>
      <dd className={cx("font-semibold", warn && "text-alpha")}>{value}</dd>
    </div>
  );
}
