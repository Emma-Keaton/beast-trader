import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Check, ChevronDown, RefreshCw } from "lucide-react";
import { PrivyProvider, useCreateWallet, useExportWallet, usePrivy, useSigners, type PrivyClientConfig } from "@privy-io/react-auth";
import { useCreateWallet as useCreateSolana, useExportWallet as useExportSolana } from "@privy-io/react-auth/solana";
import { arbitrum, avalanche, base, bsc, mainnet, polygon } from "viem/chains";
import { api, type ChainBalance, type Order, type WalletView } from "../lib/api";
import { fmtUsd, tradeFailed, tradeStatus } from "../lib/format";
import { useToast } from "../components/Toast";
import { Help, type Topic } from "../components/Guide";
import { Card, ConfirmModal, cx } from "../components/ui";
import { CopyAddress, FundingGuide } from "./funding";
import { LinkWallet } from "./linking";
import { WithdrawForm } from "./withdraw";

const CONFIG: PrivyClientConfig = {
  // The same account people already use for the app, so there is no code to wait for.
  loginMethods: ["telegram"],
  appearance: { theme: "dark", accentColor: "#14b8a6", landingHeader: "Your trading wallet" },
  embeddedWallets: { ethereum: { createOnLogin: "users-without-wallets" }, solana: { createOnLogin: "users-without-wallets" } },
  supportedChains: [base, arbitrum, bsc, polygon, avalanche, mainnet],
  defaultChain: base,
};

type Props = { view: WalletView; reload: () => Promise<void> };

export default function TradingWalletFlow(props: Props) {
  return (
    <PrivyProvider appId={props.view.appId} config={CONFIG}>
      <Flow {...props} />
    </PrivyProvider>
  );
}

function Step({ n, title, done, open, onToggle, topic, children }: { n: number; title: string; done: boolean; open: boolean; onToggle: () => void; topic: Topic; children: ReactNode }) {
  return (
    <Card>
      <div className="flex items-center gap-1 pr-3">
        <button type="button" aria-expanded={open} onClick={onToggle} className="flex min-h-14 min-w-0 flex-1 items-center gap-3 px-4 text-left">
          <span className={cx("grid h-7 w-7 shrink-0 place-items-center rounded-full text-sm font-bold", done ? "bg-brand-600 text-white" : "bg-brand-500/15 text-brand-700 dark:text-brand-300")}>
            {done ? <Check size={16} aria-label="Done" /> : n}
          </span>
          <span className="min-w-0 flex-1 font-display font-bold">{title}</span>
          <ChevronDown size={18} className={cx("shrink-0 text-slate-400 transition-transform", open && "rotate-180")} />
        </button>
        <Help topic={topic} />
      </div>
      {open && <div className="space-y-4 border-t border-slate-200 p-4 text-sm leading-relaxed dark:border-slate-800">{children}</div>}
    </Card>
  );
}

function Flow({ view, reload }: Props) {
  const toast = useToast();
  const { ready, authenticated, login, logout, user, getAccessToken } = usePrivy();
  const { addSigners, removeSigners } = useSigners();
  const { createWallet } = useCreateWallet();
  const { createWallet: createSolana } = useCreateSolana();
  const { exportWallet } = useExportWallet();
  const { exportWallet: exportSolana } = useExportSolana();

  const mine = useMemo(() => {
    const find = (type: string) =>
      user?.linkedAccounts.find((a) => a.type === "wallet" && a.chainType === type && (a.walletClientType === "privy" || a.walletClientType === "privy-v2")) as { address: string; delegated?: boolean } | undefined;
    return { solana: find("solana"), evm: find("ethereum") };
  }, [user]);
  const solana = view.solana ?? mine.solana?.address ?? null;
  const evm = view.evm ?? mine.evm?.address ?? null;
  const created = Boolean(solana && evm);
  /** Withdrawals need the login that owns the connected wallet. */
  const owner = Boolean(authenticated && mine.solana && mine.evm && mine.solana.address === solana && mine.evm.address === evm);
  const wrongLogin = Boolean(authenticated && mine.solana && view.connected && !owner);

  const [balances, setBalances] = useState<ChainBalance[] | null>(null);
  const [chain, setChain] = useState("solana");
  const [opened, setOpened] = useState<number | null>(null);
  const [busy, setBusy] = useState("");
  const [slow, setSlow] = useState(false);
  const [ask, setAsk] = useState<"stop" | Order | null>(null);
  const [way, setWay] = useState<"link" | "send">("link");
  const [withdrawing, setWithdrawing] = useState(false);

  const check = useCallback(async () => {
    if (solana && evm) await api.walletBalances({ solana, evm }).then(setBalances);
  }, [solana, evm]);
  useEffect(() => {
    void check().catch(() => {});
    const t = setInterval(() => void check().catch(() => {}), 20_000);
    return () => clearInterval(t);
  }, [check]);
  useEffect(() => {
    if (ready) return setSlow(false);
    const t = setTimeout(() => setSlow(true), 15_000);
    return () => clearTimeout(t);
  }, [ready]);

  const run = async (name: string, fn: () => Promise<unknown>) => {
    setBusy(name);
    try {
      await fn();
    } catch (e) {
      toast("error", (e as Error)?.message || "That did not work. Please try again.");
    } finally {
      setBusy("");
    }
  };

  const linked = view.linked.some((l) => (l.usable_usd ?? 0) >= 5);
  const funded = linked || Boolean(balances?.some((b) => b.ready));
  const live = view.connected && view.mode === "live";
  const next = !created ? 1 : !view.connected ? 2 : !funded ? 3 : 4;
  const open = opened ?? (live && funded ? 0 : next);
  const toggle = (n: number) => () => setOpened(open === n ? 0 : n);
  const label = (key: string) => view.chains.find((c) => c.key === key)?.label ?? key;

  async function finishCreating() {
    if (!mine.evm) await createWallet();
    if (!mine.solana) await createSolana();
  }

  async function connect() {
    const submit = async () => {
      const token = await getAccessToken();
      if (!token) throw new Error("Please sign in again.");
      await api.connectWallet(token);
    };
    const token = await getAccessToken();
    if (!token) throw new Error("Please sign in again.");
    const { policies } = await api.walletRules(token);
    // Permission may already be in place, for example after a dropped connection.
    await submit().catch(async () => {
      for (const [w, policy] of [[mine.solana!, policies.solana], [mine.evm!, policies.ethereum]] as const) {
        if (w.delegated) await removeSigners({ address: w.address });
        await addSigners({ address: w.address, signers: [{ signerId: view.signerId, policyIds: [policy] }] });
      }
      await submit();
    });
    await reload();
    setOpened(null);
    toast("success", "Connected. Beast Trader can now swap in this wallet.");
  }

  async function stop() {
    // Our side first: even if removing the permission fails, no more trades are placed.
    await api.disconnectWallet();
    await reload();
    setAsk(null);
    if (owner) {
      await removeSigners({ address: mine.solana!.address });
      await removeSigners({ address: mine.evm!.address });
      toast("success", "Stopped. The permission is removed and your money stays in the wallet.");
    } else {
      toast("info", "Trading has stopped. Sign in and press Stop again to remove the permission from the wallet too.");
    }
  }

  async function sell(o: Order) {
    const r = await api.sellPosition(o.id).finally(() => setAsk(null));
    await Promise.all([reload(), check().catch(() => {})]);
    if (r.status === "settled") toast("success", `Sold ${o.symbol} for ${r.pnl_usd != null && r.pnl_usd < 0 ? "a loss" : "a gain"} of $${fmtUsd(Math.abs(r.pnl_usd ?? 0))}`);
    else toast(tradeFailed(r) || r.status === "filled_live" ? "error" : "info", r.note ?? "Still working on it.");
  }

  const signIn = (
    <button type="button" className="btn-primary" disabled={!ready} onClick={() => login()}>{ready ? "Continue with Telegram" : "Loading"}</button>
  );

  return (
    <div className="space-y-4">
      {!ready && slow && <p role="alert" className="text-sm text-alpha">The wallet service is taking a long time. Check your connection, or switch off any blocker and reload.</p>}
      {wrongLogin && (
        <Card className="border-alpha/50 p-4 text-sm">
          <p>You are signed in with a different login from the one that owns the connected wallet, so you cannot withdraw from it here.</p>
          <button type="button" className="btn-secondary mt-3" onClick={() => void logout()}>Sign out and use the other login</button>
        </Card>
      )}
      {!view.server_live && created && <p className="muted-caption">Real-money trading is not open in this app yet. You can set everything up, and move your money, at any time.</p>}

      <Step n={1} title="Create your trading wallet" done={created} open={open === 1} onToggle={toggle(1)} topic="wallet">
        {created ? (
          <>
            <p>Your wallet is ready. It has one address for Solana and one for all the other networks.</p>
            <div><p className="field-label">Solana</p><CopyAddress address={solana!} /></div>
            <div><p className="field-label">Ethereum, Base, BNB Chain, Arbitrum, Polygon, Avalanche</p><CopyAddress address={evm!} /></div>
            <p><strong>Keep a backup.</strong> If you lose your Telegram account, only the private keys can open this wallet. Before you add money, copy both under Withdraw and wallet options below, and store them somewhere safe and offline.</p>
          </>
        ) : authenticated ? (
          <>
            <p>You are signed in. This usually finishes by itself in a few seconds.</p>
            <button type="button" className="btn-primary" disabled={busy === "create"} onClick={() => run("create", finishCreating)}>{busy === "create" ? "Creating" : "Finish creating my wallet"}</button>
          </>
        ) : (
          <>
            <p>Continue with your Telegram account and your wallet is created for you. There is nothing to install, no email and no recovery phrase.</p>
            <p>Your Telegram account is the way back in, so turn on two-step verification in Telegram's privacy settings.</p>
            {signIn}
          </>
        )}
      </Step>

      <Step n={2} title="Connect to Beast Trader" done={view.connected} open={open === 2} onToggle={toggle(2)} topic="permission">
        {view.connected ? (
          <>
            <p>Connected. Beast Trader can swap coins in this wallet, and can't send them anywhere.</p>
            <DailyLimit key={view.daily_limit_usd} view={view} reload={reload} />
          </>
        ) : !created ? (
          <p>Create your wallet first.</p>
        ) : (
          <>
            <ul className="space-y-1.5">
              <li><strong>Allows:</strong> swapping coins, up to ${view.daily_limit_usd} of buying a day. You can change this.</li>
              <li><strong>Also allows:</strong> bringing in USDC from a wallet you link yourself, up to the amount you approve there.</li>
              <li><strong>Never allows:</strong> sending coins to anyone, or seeing your private key.</li>
              <li><strong>Lasts:</strong> until you stop it on this page.</li>
            </ul>
            <p className="muted-caption">Connecting does not start real trading. You stay in practice mode until you change it.</p>
            {authenticated ? (
              <button type="button" className="btn-primary" disabled={Boolean(busy) || !mine.solana || !mine.evm} onClick={() => run("connect", connect)}>{busy === "connect" ? "Connecting" : "Give permission and connect"}</button>
            ) : signIn}
          </>
        )}
      </Step>

      <Step n={3} title="Add money" done={funded} open={open === 3} onToggle={toggle(3)} topic="fund">
        {!created ? <p>Create your wallet first.</p> : (
          <>
            <div role="group" aria-label="How to add money" className="grid grid-cols-2 gap-1 rounded-full bg-slate-200/70 p-1 dark:bg-slate-800">
              {([["link", "Link my wallet"], ["send", "Send money"]] as const).map(([k, title]) => (
                <button key={k} type="button" aria-pressed={way === k} onClick={() => setWay(k)} className={cx("min-h-10 rounded-full px-2 text-sm font-semibold", way === k ? "bg-white shadow-card dark:bg-slate-600" : "text-slate-600 dark:text-slate-300")}>{title}</button>
              ))}
            </div>
            {way === "link" ? (view.connected ? <LinkWallet view={view} reload={reload} /> : <p>Connect your trading wallet in step 2 first. Then you can link the wallet where you keep your money.</p>) : (
              <>
                <FundingGuide chains={view.chains} solana={solana!} evm={evm!} chain={chain} onChain={setChain} />
                <FundingStatus view={view} balance={balances?.find((b) => b.chain === chain)} chain={chain} loading={!balances} busy={busy === "check"} onCheck={() => run("check", check)} />
              </>
            )}
          </>
        )}
      </Step>

      <Step n={4} title="Go live" done={live} open={open === 4} onToggle={toggle(4)} topic="live">
        {live ? (
          <p>Real money is on. {view.authority === "auto" ? "The app trades by itself, inside your limits." : "You confirm each trade before it is placed."}</p>
        ) : (
          <p>You are in practice mode. Under Trading rules you choose whether you confirm each trade or the app trades alone, set your risk, and switch to real money. The app checks that everything is ready first.</p>
        )}
        <Link to="/account/rules" className={live ? "btn-secondary" : "btn-primary"}>{live ? "Change trading rules" : "Choose how to trade"}</Link>
      </Step>

      {created && (
        <Card className="p-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display font-bold">Balances</h2>
            <button type="button" className="btn-secondary !px-3 !py-2 text-xs" disabled={busy === "check"} onClick={() => run("check", check)}><RefreshCw size={14} className={busy === "check" ? "animate-spin" : ""} /> Refresh</button>
          </div>
          <Balances view={view} balances={balances} />
        </Card>
      )}

      {view.positions.length > 0 && (
        <Card className="p-4">
          <h2 className="font-display font-bold">Coins you hold</h2>
          {!live && <p className="mt-1 text-sm text-alpha">You are in practice mode or disconnected, so these are not being sold at their stop loss.</p>}
          <ul className="mt-2 divide-y divide-slate-200 text-sm dark:divide-slate-800">
            {view.positions.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="font-semibold">{o.symbol} <span className="font-normal text-slate-500 dark:text-slate-400">on {label(o.chain ?? "")}</span></p>
                  <p className="muted-caption text-xs">Paid ${fmtUsd(o.notional_usd)}{o.stop_loss ? `, sells at $${fmtUsd(o.stop_loss)}` : ""}{o.take_profit ? ` or $${fmtUsd(o.take_profit)}` : ""}</p>
                  {o.status !== "filled_live" && <p className="text-xs text-alpha">{tradeStatus(o.status)}</p>}
                  {o.note?.startsWith("could not") && <p className="text-xs text-alpha">{o.note}</p>}
                </div>
                {o.status === "filled_live" && view.connected && <button type="button" className="btn-secondary !px-4 !py-2 text-xs" disabled={Boolean(busy)} onClick={() => setAsk(o)}>Sell now</button>}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {created && (
        <Card className="p-4 text-sm">
          <button type="button" aria-expanded={withdrawing} onClick={() => setWithdrawing(!withdrawing)} className="flex min-h-10 w-full items-center justify-between text-left font-display text-base font-bold">
            Withdraw and wallet options <ChevronDown size={18} className={cx("text-slate-400 transition-transform", withdrawing && "rotate-180")} />
          </button>
          {withdrawing && (
            <div className="mt-3 space-y-6">
              {owner ? (
                <>
                  <WithdrawForm chains={view.chains} balances={balances ?? []} solana={solana!} evm={evm!} onDone={() => void check().catch(() => {})} />
                  <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
                    <p className="font-semibold">Copy your private key</p>
                    <p className="muted-caption mb-3 mt-1">Opens a private window where you can copy the key into Phantom or MetaMask. Beast Trader cannot see it. Never share it with anyone.</p>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" className="btn-secondary" onClick={() => run("export", () => exportSolana({ address: solana! }))}>Solana key</button>
                      <button type="button" className="btn-secondary" onClick={() => run("export", () => exportWallet({ address: evm! }))}>Key for other networks</button>
                    </div>
                  </div>
                </>
              ) : !wrongLogin && (
                <div className="space-y-3"><p>Sign in to withdraw. Only you can approve it.</p>{signIn}</div>
              )}
              <div className="flex flex-wrap gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
                {(view.connected || mine.solana?.delegated) && <button type="button" className="btn-danger" disabled={Boolean(busy)} onClick={() => setAsk("stop")}>Stop and remove permission</button>}
                {authenticated && <button type="button" className="btn-secondary" onClick={() => void logout()}>Sign out of wallet</button>}
              </div>
            </div>
          )}
        </Card>
      )}

      <ConfirmModal
        open={ask === "stop"}
        title="Stop trading from this wallet?"
        destructive
        body={
          <>
            <p>Beast Trader will no longer be able to trade here. Your money stays in the wallet and you can still withdraw it.</p>
            {view.positions.length > 0 && <p><strong>You still hold {view.positions.length} {view.positions.length === 1 ? "coin" : "coins"}.</strong> They will not be sold at their stop loss any more. You may want to sell them first.</p>}
          </>
        }
        confirmLabel="Stop"
        cancelLabel="Keep trading"
        busy={busy === "stop"}
        onCancel={() => setAsk(null)}
        onConfirm={() => run("stop", stop)}
      />
      <ConfirmModal
        open={Boolean(ask && ask !== "stop")}
        title={ask && ask !== "stop" ? `Sell all your ${ask.symbol}?` : ""}
        body={<p>The app sells it for USDC at the current price. The money stays in your trading wallet. This can take a minute.</p>}
        confirmLabel="Sell now"
        cancelLabel="Keep it"
        busy={busy === "sell"}
        onCancel={() => setAsk(null)}
        onConfirm={() => ask && ask !== "stop" && run("sell", () => sell(ask))}
      />
    </div>
  );
}

function FundingStatus({ view, balance, chain, loading, busy, onCheck }: { view: WalletView; balance?: ChainBalance; chain: string; loading: boolean; busy: boolean; onCheck: () => void }) {
  const c = view.chains.find((x) => x.key === chain)!;
  const row = (ok: boolean, text: string) => (
    <li className="flex items-center gap-2">
      <span className={cx("grid h-5 w-5 shrink-0 place-items-center rounded-full", ok ? "bg-brand-600 text-white" : "border border-slate-300 dark:border-slate-600")}>{ok && <Check size={12} aria-label="Done" />}</span>
      {text}
    </li>
  );
  return (
    <div className="rounded-control border border-slate-200 p-4 dark:border-slate-700" aria-live="polite">
      <p className="font-semibold">On {c.label} now</p>
      {loading ? <p className="muted-caption mt-1">Checking</p> : balance?.usdc == null || balance.native == null ? (
        <p className="muted-caption mt-1">{c.label} could not be read just now. It will be checked again shortly.</p>
      ) : (
        <ul className="mt-2 space-y-1.5">
          {row(balance.usdc >= 5, balance.usdc >= 5 ? `$${balance.usdc.toFixed(2)} in USDC` : `$${balance.usdc.toFixed(2)} in USDC. Add at least $5.`)}
          {row(balance.native >= c.minNative, balance.native >= c.minNative ? `Enough ${c.native} for fees` : `Not enough ${c.native} for fees. Add about ${c.minNative * 3}.`)}
        </ul>
      )}
      <button type="button" className="btn-secondary mt-3 !px-4 !py-2 text-xs" disabled={busy} onClick={onCheck}>{busy ? "Checking" : "I sent it, check now"}</button>
      <p className="muted-caption mt-2 text-xs">Usually arrives within a minute or two. Exchanges can take longer.</p>
    </div>
  );
}

function Balances({ view, balances }: { view: WalletView; balances: ChainBalance[] | null }) {
  if (!balances) return <p className="muted-caption mt-2">Checking</p>;
  const shown = balances.filter((b) => b.usdc == null || b.usdc > 0 || (b.native ?? 0) > 0);
  if (!shown.length) return <p className="muted-caption mt-2">Nothing here yet. Step 3 shows how to add money.</p>;
  return (
    <ul className="mt-2 divide-y divide-slate-200 text-sm dark:divide-slate-800">
      {shown.map((b) => {
        const c = view.chains.find((x) => x.key === b.chain);
        if (!c) return null;
        return (
          <li key={b.chain} className="flex items-center justify-between gap-3 py-2.5">
            <span>{c.label}</span>
            {b.usdc == null || b.native == null ? <span className="muted-caption text-xs">Could not be read</span> : (
              <span className="tnum text-right font-mono text-xs"><span className="text-sm font-semibold">${b.usdc.toFixed(2)}</span><br />{Number(b.native.toPrecision(4))} {c.native}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function DailyLimit({ view, reload }: Props) {
  const toast = useToast();
  const [value, setValue] = useState(String(view.daily_limit_usd));
  const [busy, setBusy] = useState(false);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api.walletLimit(Number(value));
      await reload();
      toast("success", "Daily limit saved");
    } catch (err) {
      toast("error", (err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={save}>
      <label htmlFor="daily-limit" className="field-label">Most to spend on buying in 24 hours (USD)</label>
      <div className="flex gap-2">
        <input id="daily-limit" className="input tnum" type="number" min={view.dailyLimit.min} max={view.dailyLimit.max} value={value} onChange={(e) => setValue(e.target.value)} />
        <button type="submit" className="btn-secondary" disabled={busy || value === String(view.daily_limit_usd)}>Save</button>
      </div>
    </form>
  );
}
