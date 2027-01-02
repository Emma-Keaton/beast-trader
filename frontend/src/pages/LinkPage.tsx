import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { shortAddr } from "../lib/format";
import { about, confirm, prepare, watchWallets, type LinkReady, type LinkRequest, type OwnWallet } from "../wallet/ownWallet";

const BOT = (import.meta.env.VITE_TELEGRAM_BOT as string | undefined) || "beast_trading_quant_bot";
const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const why = (e: unknown) => ((e as { code?: number }).code === 4001 || /reject|denied|cancel/i.test((e as Error)?.message ?? "") ? "You cancelled it in your wallet. Nothing was changed." : (e as Error)?.message || "That did not work. Please try again.");

type Connected = Awaited<ReturnType<OwnWallet["connect"]>>;

/** Opens inside the person's own wallet, where nobody is signed in to Beast. The pass in the address says what it is for. */
export default function LinkPage({ token }: { token: string }) {
  const [ask, setAsk] = useState<LinkRequest | null>(null);
  const [wallets, setWallets] = useState<OwnWallet[]>([]);
  const [mine, setMine] = useState<Connected | null>(null);
  const [ready, setReady] = useState<LinkReady | null>(null);
  const [own, setOwn] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [dead, setDead] = useState("");

  useEffect(() => {
    about(token).then(setAsk).catch((e: Error) => setDead(e.message));
  }, [token]);
  const kind = ask?.chain.kind;
  useEffect(() => (kind ? watchWallets(kind, setWallets) : undefined), [kind]);

  async function run(name: string, fn: () => Promise<void>) {
    setBusy(name);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(why(e));
    } finally {
      setBusy("");
    }
  }

  const connect = (w: OwnWallet) => run("connect", async () => {
    const c = await w.connect();
    setReady(await prepare(token, c.address));
    setMine(c);
  });

  const approve = () => run("approve", async () => {
    // Asked again: on Solana a transaction must be recent, and balances may have moved.
    const now = await prepare(token, mine!.address);
    setReady(now);
    await mine!.approve(now);
    setBusy("check");
    for (let i = 0; i < 30; i++) {
      if ((await confirm(token, mine!.address).catch(() => ({ done: false }))).done) return setDone(true);
      await wait(3000);
    }
    throw new Error("Your wallet sent it, but the network has not confirmed it yet. Press the button below to look again. Don't approve a second time.");
  });
  const look = () => run("check", async () => {
    if ((await confirm(token, mine!.address)).done) setDone(true);
    else throw new Error("It is not there yet. Wait a minute and look again.");
  });

  const removing = ask?.cap_usd === 0;
  const poor = ready && !removing && (ready.native < ready.fees + ready.extra_sol ? `You need about ${Number((ready.fees + ready.extra_sol).toPrecision(2))} ${ready.chain.native} on ${ready.chain.label} in this wallet to cover the network fees.` : !ready.has_account ? `This wallet has no USDC on ${ready.chain.label} yet. Add some first, then come back.` : "");

  return (
    <main className="mx-auto min-h-dvh w-full max-w-md space-y-5 p-6 text-sm leading-relaxed">
      <img src="/icon-192.png" alt="" className="h-14 w-14 rounded-2xl" />
      {dead ? (
        <><h1 className="font-display text-2xl font-bold">This link can't be used</h1><p>{dead}</p></>
      ) : done ? (
        <>
          <span className="grid h-12 w-12 place-items-center rounded-full bg-brand-600 text-white"><Check size={24} /></span>
          <h1 className="font-display text-2xl font-bold">{removing ? "The allowance is removed" : "Your wallet is linked"}</h1>
          <p>{removing ? "Beast can no longer use money from this wallet." : `Beast can now use up to ${usd(ask!.cap_usd)} of USDC from ${shortAddr(mine!.address)}. Your money stays in this wallet until a trade needs it.`}</p>
          <a className="btn-primary w-full" href={`https://t.me/${BOT}?start=app`}>Back to Beast Trader</a>
        </>
      ) : !ask ? <p role="status">Loading</p> : (
        <>
          <h1 className="font-display text-2xl font-bold">{removing ? "Take back your allowance" : "Link this wallet to Beast Trader"}</h1>
          {!removing && (
            <div role="alert" className="rounded-control border border-red-600/70 p-4">
              <p className="font-semibold">Did someone send you this link? Close this page.</p>
              <p className="mt-1">It lets the Beast Trader account that made the link spend your USDC. Only go on if that account is yours.</p>
            </div>
          )}
          <dl className="space-y-3">
            <div><dt className="font-semibold">Network</dt><dd>{ask.chain.label}</dd></div>
            {!removing && <div><dt className="font-semibold">Most Beast can use</dt><dd>{usd(ask.cap_usd)} of USDC in total. After that you link again.</dd></div>}
            <div><dt className="font-semibold">Trading wallet</dt><dd className="break-all font-mono text-xs">{ask.spender}</dd></div>
          </dl>
          {!mine ? (
            <>
              {!removing && (
                <label className="flex cursor-pointer items-start gap-3 rounded-control border border-slate-300 p-3 dark:border-slate-700">
                  <input type="checkbox" className="mt-1 h-4 w-4 accent-teal-600" checked={own} onChange={(e) => setOwn(e.target.checked)} />
                  <span>I made this link myself in Beast Trader, just now.</span>
                </label>
              )}
              {wallets.length ? wallets.map((w) => (
                <button key={w.name} type="button" className="btn-primary w-full" disabled={(!removing && !own) || Boolean(busy)} onClick={() => void connect(w)}>{busy ? "Connecting" : `Connect ${w.name}`}</button>
              )) : <p>No wallet was found in this browser. Open this page in your wallet app's own browser, or on a computer where your wallet's extension is installed.</p>}
            </>
          ) : ready && (
            <>
              <p>Connected: <span className="font-mono">{shortAddr(mine.address)}</span>, with {usd(ready.usdc)} of USDC.</p>
              {!removing && (
                <ul className="list-disc space-y-1 pl-5">
                  <li>{ready.chain.kind === "evm" && ready.fees > 0 ? "Your wallet asks twice: once for the allowance, once to send a little for network fees." : "Your wallet asks you once."}</li>
                  {ready.fees > 0 && <li>{Number(ready.fees.toPrecision(3))} {ready.chain.native} goes to your trading wallet to pay network fees.</li>}
                  <li>It may warn you about an allowance. That is what this is, so check that the amount and the trading wallet match.</li>
                </ul>
              )}
              {poor ? <p role="alert" className="text-amber-800 dark:text-amber-300">{poor}</p> : (
                <button type="button" className="btn-primary w-full" disabled={Boolean(busy)} onClick={() => void approve()}>{busy === "approve" ? "Look in your wallet" : busy === "check" ? "Waiting for the network" : removing ? "Remove the allowance" : "Approve in my wallet"}</button>
              )}
              {error && !busy && !poor && <button type="button" className="btn-secondary w-full" onClick={() => void look()}>I approved it, look again</button>}
            </>
          )}
          {error && <p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
          <p className="muted-caption text-xs">Beast Trader never asks for your recovery phrase or private key.</p>
        </>
      )}
    </main>
  );
}
