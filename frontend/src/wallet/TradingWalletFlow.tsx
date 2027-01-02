import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Check, ChevronDown, RefreshCw } from "lucide-react";
import { PrivyProvider, useCreateWallet, useExportWallet, useLinkAccount, useLogin, useMfaEnrollment, usePrivy, useSigners, type PrivyClientConfig } from "@privy-io/react-auth";
import { useCreateWallet as useCreateSolana, useExportWallet as useExportSolana } from "@privy-io/react-auth/solana";
import { arbitrum, avalanche, base, bsc, mainnet, polygon } from "viem/chains";
import { api, type ChainBalance, type Order, type WalletView } from "../lib/api";
import { fmtUsd, tradeFailed, tradeStatus } from "../lib/format";
import { useToast } from "../components/Toast";
import { Help, type Topic } from "../components/Guide";
import { Card, ConfirmModal, cx } from "../components/ui";
import { AddMoney, startFor } from "./funding";
import { WithdrawForm } from "./withdraw";

const CONFIG: PrivyClientConfig = {
  // Telegram is the account people already use here. Email is only the way back in when that is lost.
  loginMethods: ["telegram", "email"],
  appearance: { theme: "dark", accentColor: "#14b8a6", landingHeader: "Your Beast wallet" },
  embeddedWallets: { ethereum: { createOnLogin: "users-without-wallets" }, solana: { createOnLogin: "users-without-wallets" } },
  supportedChains: [base, arbitrum, bsc, polygon, avalanche, mainnet],
  defaultChain: base,
};

/** Kept for this visit, because signing in with Telegram can reload the page halfway. */
const WANTED = "beast-wallet-wanted";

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
  const { ready, authenticated, logout, user, getAccessToken } = usePrivy();
  const { login } = useLogin({ onError: () => want(false) });
  const { addSigners, removeSigners } = useSigners();
  const { showMfaEnrollmentModal } = useMfaEnrollment();
  const { linkEmail } = useLinkAccount({ onSuccess: ({ linkMethod }) => { if (linkMethod === "email") void run("email", syncBackup); } });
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
  const [opened, setOpened] = useState<number | null>(null);
  const [busy, setBusy] = useState("");
  const [slow, setSlow] = useState(false);
  const [ask, setAsk] = useState<"stop" | Order | null>(null);
  const asked = window.location.hash === "#withdraw";
  const [withdrawing, setWithdrawing] = useState(asked);
  const withdrawal = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (asked) withdrawal.current?.scrollIntoView();
  }, [asked, created]);
  const [wanted, setWanted] = useState(() => sessionStorage.getItem(WANTED) === "1");
  const tries = useRef(0);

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
  const funded = linked || Boolean(balances?.some((b) => (b.usdc ?? 0) + (b.usdt ?? 0) >= startFor(view, b.chain) * 0.8));
  const live = view.connected && view.mode === "live";
  const next = !view.connected ? 1 : !view.backup ? 2 : !funded ? 3 : 4;
  const open = opened ?? (live && funded ? 0 : next);
  const toggle = (n: number) => () => setOpened(open === n ? 0 : n);
  const label = (key: string) => view.chains.find((c) => c.key === key)?.label ?? key;

  const want = (on: boolean) => {
    if (on) sessionStorage.setItem(WANTED, "1");
    else sessionStorage.removeItem(WANTED);
    setWanted(on);
  };
  // One tap: sign in, make both wallets and give the permission just agreed to.
  function begin() {
    tries.current = 0;
    want(true);
    if (!authenticated) login({ loginMethods: ["telegram"] });
  }
  // The way back in after losing Telegram. It agrees to nothing.
  function byEmail() {
    want(false);
    login({ loginMethods: ["email"] });
  }
  const token = async () => {
    const t = await getAccessToken();
    if (!t) throw new Error("Please sign in again.");
    return t;
  };
  async function syncBackup() {
    const { wallet } = await api.walletBackup(await token());
    await reload();
    setOpened(null);
    if (wallet.backup) toast("success", "Backup email added");
  }
  useEffect(() => {
    if (!wanted || !ready || !authenticated || busy) return;
    if (view.connected) return want(false);
    // The wallet service usually makes both by itself within a few seconds.
    const t = setTimeout(() => {
      void run("connect", async () => {
        if (mine.evm && mine.solana) {
          want(false);
          return connect();
        }
        try {
          await (mine.evm ? createSolana() : createWallet());
        } catch (e) {
          // It may have been made in the same moment, so look again before giving up.
          if (++tries.current < 3) return;
          want(false);
          throw e;
        }
      });
    }, mine.evm && mine.solana ? 0 : 4000);
    return () => clearTimeout(t);
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, ready, authenticated, busy, mine.evm?.address, mine.solana?.address, view.connected]);

  async function connect() {
    const submit = async () => {
      await api.connectWallet(await token());
    };
    const { policies } = await api.walletRules(await token());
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
    toast("success", "Your Beast wallet is ready");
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
    <button type="button" className="btn-primary" disabled={!ready} onClick={() => login({ loginMethods: ["telegram"] })}>{ready ? "Continue with Telegram" : "Loading"}</button>
  );

  return (
    <div className="space-y-4">
      {!ready && slow && <p role="alert" className="text-sm text-alpha">The wallet service is taking a long time. Check your connection, or switch off any blocker and reload.</p>}
      {wrongLogin && (
        <Card className="border-alpha/50 p-4 text-sm">
          <p>You are signed in with a different login from the one that owns this wallet, so you can't withdraw from it here.</p>
          <button type="button" className="btn-secondary mt-3" onClick={() => void logout()}>Sign out and use the other login</button>
        </Card>
      )}
      {!view.server_live && created && <p className="muted-caption">Real-money trading is not open in this app yet. You can set everything up, and move your money, at any time.</p>}

      {view.care.waiting.length > 0 && (
        <Card className="p-4 text-sm"><p className="font-semibold">We're getting your wallet ready</p><p className="mt-1">Your money on {view.care.waiting.map(label).join(" and ")} is safe and has not been touched. We'll message you when Beast can start.</p></Card>
      )}

      <Step n={1} title="Create your Beast wallet" done={view.connected} open={open === 1} onToggle={toggle(1)} topic="wallet">
        {view.connected ? (
          <>
            <p>Your wallet works on all {view.chains.length} networks. Beast can swap coins in it, and can't send them anywhere.</p>
            <DailyLimit key={view.daily_limit_usd} view={view} reload={reload} />
          </>
        ) : !view.invited ? (
          <>
            <p><strong>Real money is open to invited testers for now.</strong> You can use everything in the app with practice money, and we'll open this to more people later.</p>
            {!authenticated && <button type="button" className="btn-secondary" disabled={!ready} onClick={byEmail}>I already have a wallet, use my backup email</button>}
          </>
        ) : (
          <>
            <p>One tap makes a wallet that belongs to you and works on {view.chains.length} networks. There is nothing to install and no recovery phrase.</p>
            <ul className="space-y-1.5">
              <li><strong>Beast can:</strong> swap coins in it, buying for up to ${view.daily_limit_usd} a day. You can change this.</li>
              <li><strong>Beast can't:</strong> send your money to anyone, or see your private key.</li>
              <li><strong>You can:</strong> take your money out or stop this at any time.</li>
            </ul>
            <p className="muted-caption">This doesn't start trading with real money. You switch that on yourself, in the last step.</p>
            <button type="button" className="btn-primary" disabled={!ready || (wanted && authenticated) || Boolean(busy)} onClick={begin}>{!ready ? "Loading" : (wanted && authenticated) || busy === "connect" ? "Making your wallet" : "Agree and create my wallet"}</button>
            {!authenticated && <button type="button" className="block min-h-10 text-sm font-semibold text-brand-700 dark:text-brand-300" disabled={!ready} onClick={byEmail}>I lost my old Telegram account</button>}
          </>
        )}
      </Step>

      <Step n={2} title="Add a backup email" done={view.backup} open={open === 2} onToggle={toggle(2)} topic="backup">
        {!view.connected ? <p>Create your wallet first.</p> : (
          <>
            <p>{view.backup ? "Your backup email is in place. If you ever lose your Telegram account, it gets you back to your money." : "Your Telegram account opens this wallet. If you lose it, this email is how you get back to your money, so Beast needs it before it trades real money."}</p>
            {!view.backup && <p className="muted-caption">You get a code by email to confirm it. Use an address you will keep, with a strong password of its own.</p>}
            {!authenticated ? signIn : !view.backup && <button type="button" className="btn-primary" disabled={Boolean(busy)} onClick={() => (user?.email ? void run("email", syncBackup) : linkEmail())}>{busy === "email" ? "Checking" : user?.email ? "Check again" : "Add my email"}</button>}
          </>
        )}
      </Step>

      <Step n={3} title="Add money" done={funded} open={open === 3} onToggle={toggle(3)} topic="fund">
        {!view.connected ? <p>Create your wallet first.</p> : !view.backup ? <p>Add your backup email first. Then your money is safe even if you lose Telegram.</p>
          : <AddMoney view={view} solana={solana!} evm={evm!} balances={balances} busy={busy === "check"} onCheck={() => void run("check", check)} reload={reload} />}
      </Step>

      <Step n={4} title="Let Beast trade" done={live} open={open === 4} onToggle={toggle(4)} topic="live">
        {live ? (
          <p>Real money is on. {view.authority === "auto" ? "Beast trades by itself, inside your limits." : "You confirm each trade before it is placed."}</p>
        ) : (
          <p>You are using practice money. On the next page you choose how careful Beast is and switch to real money. It checks that everything is ready first.</p>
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
        <div ref={withdrawal} className="scroll-mt-20"><Card className="p-4 text-sm">
          <button type="button" aria-expanded={withdrawing} onClick={() => setWithdrawing(!withdrawing)} className="flex min-h-10 w-full items-center justify-between text-left font-display text-base font-bold">
            Withdraw and wallet options <ChevronDown size={18} className={cx("text-slate-400 transition-transform", withdrawing && "rotate-180")} />
          </button>
          {withdrawing && (
            <div className="mt-3 space-y-6">
              {owner ? (
                <>
                  <WithdrawForm chains={view.chains} balances={balances ?? []} solana={solana!} evm={evm!} onDone={() => void check().catch(() => {})} />
                  <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
                    <p className="font-semibold">Save your private keys{view.keys_saved && <span className="ml-2 text-xs font-normal text-slate-500 dark:text-slate-400">Saved</span>}</p>
                    <p className="muted-caption">With these keys the money stays yours, whatever happens to Telegram or to this app. Each opens in a private window that Beast can't see. Write them down or keep them in a password manager. Anyone who has them can take everything, so never send them to anybody. Beast never asks for them.</p>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" className="btn-secondary" onClick={() => run("export", () => exportSolana({ address: solana! }))}>Solana key</button>
                      <button type="button" className="btn-secondary" onClick={() => run("export", () => exportWallet({ address: evm! }))}>Key for other networks</button>
                      {!view.keys_saved && view.connected && <button type="button" className="btn-secondary" disabled={Boolean(busy)} onClick={() => run("saved", async () => { await api.keysSaved(); await reload(); })}>I saved both</button>}
                    </div>
                  </div>
                  <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
                    <p className="font-semibold">Extra lock for withdrawals</p>
                    <p className="muted-caption">{user?.mfaMethods.length ? "On. Withdrawing or showing a key asks for a code from your authenticator app. Beast keeps trading as normal." : "Ask for a code from an authenticator app, such as Google Authenticator, before money leaves or a key is shown. Beast keeps trading as normal."}</p>
                    <button type="button" className="btn-secondary" disabled={Boolean(busy)} onClick={() => run("lock", showMfaEnrollmentModal)}>{user?.mfaMethods.length ? "Change the lock" : "Add the lock"}</button>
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
        </Card></div>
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
        body={<p>The app sells it for USDC at the current price. The money stays in your Beast wallet. This can take a minute.</p>}
        confirmLabel="Sell now"
        cancelLabel="Keep it"
        busy={busy === "sell"}
        onCancel={() => setAsk(null)}
        onConfirm={() => ask && ask !== "stop" && run("sell", () => sell(ask))}
      />
    </div>
  );
}

function Balances({ view, balances }: { view: WalletView; balances: ChainBalance[] | null }) {
  if (!balances) return <p className="muted-caption mt-2">Checking</p>;
  const shown = balances.filter((b) => b.usdc == null || b.usdc > 0 || (b.usdt ?? 0) > 0 || (b.native ?? 0) > 0);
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
              <span className="tnum text-right font-mono text-xs"><span className="text-sm font-semibold">${(b.usdc + (b.usdt ?? 0)).toFixed(2)}</span><br />{Number(b.native.toPrecision(4))} {c.native}</span>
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
