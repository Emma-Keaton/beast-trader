// Fixed lists of steps: `Steps` keys them by position.
/* oxlint-disable react/jsx-key */
import { useState, type ReactNode } from "react";
import { Check, ChevronRight, Copy, ExternalLink } from "lucide-react";
import { renderSVG } from "uqr";
import { api, type ChainBalance, type Funding, type WalletChain, type WalletView } from "../lib/api";
import { Steps } from "../components/Guide";
import { cx } from "../components/ui";
import { LinkWallet } from "./linking";

export function CopyAddress({ address }: { address: string }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setFailed(true);
    }
  }
  return (
    <div>
      <div className="flex items-center gap-2 rounded-control border border-slate-300 p-2 pl-3 dark:border-slate-700">
        <span className="min-w-0 flex-1 select-all break-all font-mono text-xs">{address}</span>
        <button type="button" onClick={copy} className="btn-secondary shrink-0 !px-3 !py-2 text-xs">
          {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? "Copied" : "Copy"}
        </button>
      </div>
      {failed && <p className="mt-1 text-xs text-alpha">Copying is blocked here. Press and hold the address to copy it.</p>}
    </div>
  );
}

/** What exchanges call each network on their send page. */
const ON_EXCHANGE: Record<string, string> = {
  solana: "Solana (SOL)", base: "Base", arbitrum: "Arbitrum One", bsc: "BNB Smart Chain (BEP20)", polygon: "Polygon (POL)", avalanche: "Avalanche C-Chain", ethereum: "Ethereum (ERC20)",
};
/** USDT is rare on Base, so exchanges there mostly send USDC. */
const dollar = (c: WalletChain) => (c.key === "base" ? "USDC" : "USDT or USDC");
export const startFor = (view: WalletView, chain: string) => (chain === "ethereum" ? view.start_usd_ethereum : view.start_usd);

const EXCHANGES = [
  { id: "quidax", label: "Quidax", url: "https://www.quidax.io" },
  { id: "bybit", label: "Bybit", url: "https://www.bybit.com" },
  { id: "binance", label: "Binance", url: "https://www.binance.com" },
  { id: "okx", label: "OKX", url: "https://www.okx.com" },
  { id: "kucoin", label: "KuCoin", url: "https://www.kucoin.com" },
  { id: "other", label: "Another one", url: "" },
] as const;
const nameOf = (id: string | null) => (id === "other" || !id ? "your exchange" : (EXCHANGES.find((e) => e.id === id)?.label ?? "your exchange"));

function Pick<T extends string>({ label, options, value, onPick }: { label: string; options: { id: T; label: string }[]; value: T | null; onPick: (id: T) => void }) {
  return (
    <div>
      <p className="field-label">{label}</p>
      <div className="flex flex-wrap gap-2" role="group" aria-label={label}>
        {options.map((o) => (
          <button key={o.id} type="button" aria-pressed={o.id === value} onClick={() => onPick(o.id)}
            className={cx("min-h-10 rounded-control border px-3 text-sm", o.id === value ? "border-brand-500 bg-brand-500/10 font-semibold text-brand-700 dark:text-brand-300" : "border-slate-300 dark:border-slate-700")}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function ChainPick({ view, chain, onChain }: { view: WalletView; chain: WalletChain; onChain: (key: string) => void }) {
  return (
    <div>
      <label htmlFor="fund-chain" className="field-label">Network</label>
      <select id="fund-chain" className="input" value={chain.key} onChange={(e) => onChain(e.target.value)}>
        {view.chains.map((x) => <option key={x.key} value={x.key}>{x.label}{x.key === "solana" ? " (suggested)" : ""}</option>)}
      </select>
      <p className="muted-caption mt-1.5 text-xs">{chain.key === "ethereum" ? `Fees on Ethereum are high, so Beast needs $${view.start_usd_ethereum} there. The other networks need $${view.start_usd}.` : "A network is the road the money travels on. Solana is cheap, quick, and has plenty of coins."}</p>
    </div>
  );
}

/** Who pays the network for the first steps. */
const FeeNote = ({ view, chain }: { view: WalletView; chain: WalletChain }) =>
  view.fees_paid_on.includes(chain.key)
    ? <p className="muted-caption text-xs">Network fee: handled by Beast once ${startFor(view, chain.key)} has arrived.</p>
    : <p className="rounded-control bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">On {chain.label}, also send about {chain.minNative * 3} {chain.native} to the same address. It pays the network fees. After that Beast keeps it topped up.</p>;

function Address({ chain, address }: { chain: WalletChain; address: string }) {
  return (
    <div>
      <p className="field-label">Your Beast wallet's {chain.label} address</p>
      <CopyAddress address={address} />
      <details className="mt-2">
        <summary className="cursor-pointer py-1 text-sm font-medium text-brand-600 dark:text-brand-300">Show a code to scan from another phone</summary>
        <div className="mt-2 w-44 rounded-control bg-white p-2" role="img" aria-label={`Code for ${address}`} dangerouslySetInnerHTML={{ __html: renderSVG(address) }} />
      </details>
    </div>
  );
}

const WALLETS = [{ id: "phantom", label: "Phantom" }, { id: "solflare", label: "Solflare" }, { id: "metamask", label: "MetaMask" }, { id: "trust", label: "Trust Wallet" }, { id: "other", label: "Another one" }] as const;
type OwnWallet = (typeof WALLETS)[number]["id"];
/** Networks each wallet can send from. Solflare is Solana only. */
const worksWith = (s: OwnWallet, c: WalletChain) => (s === "solflare" ? c.kind === "solana" : s === "phantom" ? ["solana", "base", "ethereum", "polygon"].includes(c.key) : true);

function walletSteps(s: OwnWallet, c: WalletChain): ReactNode[] {
  const coin = <strong>{dollar(c)}</strong>;
  const net = <strong>{c.label}</strong>;
  const open = {
    phantom: [<>Open Phantom and tap <strong>Send</strong>.</>, <>Choose {coin} on {net}. Phantom shows the network on the coin's icon.</>],
    solflare: [<>Open Solflare and tap <strong>Send</strong>.</>, <>Choose {coin}.</>],
    metamask: [<>Open MetaMask and switch the network to {net}.</>, <>Tap <strong>Send</strong> and choose {coin}.</>],
    trust: [<>Open Trust Wallet and tap <strong>Send</strong>.</>, <>Search for {coin} and pick the one labelled {net}.</>],
    other: [<>Open your wallet and look for <strong>Send</strong>.</>, <>Choose {coin} on {net}.</>],
  }[s];
  return [...open, <>Paste the address from above. Check that the first and last four characters match.</>, <>Send about $5 first. When it shows up below, send the rest.</>];
}

type Props = { view: WalletView; solana: string; evm: string; balances: ChainBalance[] | null; busy: boolean; onCheck: () => void; reload: () => Promise<void> };

const WAYS = [
  { from: "exchange", title: "I have an exchange account", hint: "Binance, Bybit, Quidax and others" },
  { from: "wallet", title: "I have a wallet", hint: "Phantom, MetaMask, Trust Wallet and others" },
  { from: "none", title: "I have no crypto yet", hint: "Start from naira or another currency" },
] as const;

/** Adding money, one small step at a time. The place is kept on the server, so people can stop and go on later. */
export function AddMoney({ view, solana, evm, balances, busy, onCheck, reload }: Props) {
  const [f, setF] = useState<Funding | null>(view.funding);
  const [own, setOwn] = useState<OwnWallet>("phantom");
  const [way, setWay] = useState<"send" | "link">("send");
  const go = (next: Funding | null) => {
    setF(next);
    // If this can't be saved, they only lose their place.
    api.saveFunding(next ?? { from: null }).catch(() => {});
  };

  if (!f) {
    return (
      <div className="space-y-3">
        <p className="text-base font-semibold">Where is your money now?</p>
        {WAYS.map((w) => (
          <button key={w.from} type="button" onClick={() => go({ from: w.from, step: 0, exchange: w.from === "none" ? "quidax" : null, chain: "solana" })}
            className="flex min-h-16 w-full items-center justify-between gap-3 rounded-control border border-slate-300 px-4 py-3 text-left hover:border-brand-500 dark:border-slate-700">
            <span><span className="font-semibold">{w.title}</span><span className="muted-caption block text-xs">{w.hint}</span></span>
            <ChevronRight size={18} className="shrink-0 text-slate-400" />
          </button>
        ))}
        <p className="muted-caption text-xs">Only add what you can afford to lose. Beast needs at least ${view.start_usd} to start, because the smallest trade is $5 and it never puts more than a tenth of your money into one.</p>
      </div>
    );
  }

  const c = view.chains.find((x) => x.key === f.chain) ?? view.chains[0];
  const address = c.kind === "solana" ? solana : evm;
  const have = balances?.find((b) => b.chain === c.key);
  const arrived = (have?.usdc ?? 0) + (have?.usdt ?? 0);
  const need = startFor(view, c.key);
  const shop = nameOf(f.exchange);
  const site = EXCHANGES.find((e) => e.id === f.exchange)?.url;
  const status = <FundingStatus view={view} balance={have} chain={c} loading={!balances} busy={busy} onCheck={onCheck} />;
  const set = (patch: Partial<Funding>) => go({ ...f, ...patch });
  const visit = site && <a className="btn-secondary" href={site} target="_blank" rel="noreferrer">Open {shop} <ExternalLink size={14} /></a>;

  const p2p = (
    <p className="rounded-control bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300"><strong>Careful with P2P.</strong> There you pay a stranger's bank account. Banks have frozen accounts after such payments. If you use it, choose sellers with many completed trades, pay from your own account, and never write crypto words in the bank transfer.</p>
  );

  const sending = [
    {
      title: "Choose the network and copy your address",
      body: <><ChainPick view={view} chain={c} onChain={(chain) => set({ chain })} /><Address chain={c} address={address} /></>,
      ready: true,
    },
    {
      title: "Send a small test",
      body: (
        <>
          <Steps items={[
            <>In {shop === "your exchange" ? shop : <strong>{shop}</strong>}, open <strong>Send</strong> or <strong>Withdraw</strong> and choose <strong>{dollar(c)}</strong>.</>,
            <>Paste your Beast wallet address. Check that the first and last four characters match.</>,
            <>Set the network to <strong>{ON_EXCHANGE[c.key] ?? c.label}</strong>. This matters most: money sent on another network can be lost. <strong>Never choose TRC20 (Tron).</strong></>,
            <>If it asks for a memo or tag, leave it empty.</>,
            <>Send the smallest amount it allows, often $5 to $10. Look at the fee it shows before you confirm.</>,
          ]} />
          <CopyAddress address={address} />
          {status}
        </>
      ),
      ready: arrived >= 1,
      wait: "Waiting for your test to arrive",
    },
    {
      title: "Send the rest",
      body: (
        <>
          <p>The way works. Send the rest exactly like before, so that there is at least <strong>${need}</strong> on {c.label}. Only send what you can afford to lose.</p>
          <FeeNote view={view} chain={c} />
          <CopyAddress address={address} />
          {status}
        </>
      ),
      ready: arrived >= need,
      wait: `Waiting for $${need}`,
    },
  ];

  const pages: { title: string; body: ReactNode; ready: boolean; wait?: string }[] =
    f.from === "wallet" ? [{
      title: "From your own wallet",
      body: (
        <>
          <div role="group" aria-label="How to add money" className="grid grid-cols-2 gap-1 rounded-full bg-slate-200/70 p-1 dark:bg-slate-800">
            {([["send", "Send money"], ["link", "Link my wallet"]] as const).map(([k, title]) => (
              <button key={k} type="button" aria-pressed={way === k} onClick={() => setWay(k)} className={cx("min-h-10 rounded-full px-2 text-sm font-semibold", way === k ? "bg-white shadow-card dark:bg-slate-600" : "text-slate-600 dark:text-slate-300")}>{title}</button>
            ))}
          </div>
          {way === "link" ? <LinkWallet view={view} reload={reload} /> : (
            <>
              <ChainPick view={view} chain={c} onChain={(chain) => set({ chain })} />
              <Address chain={c} address={address} />
              <Pick label="Which wallet do you use?" options={WALLETS.filter((w) => worksWith(w.id, c)).map((w) => ({ id: w.id as OwnWallet, label: w.label }))} value={worksWith(own, c) ? own : "metamask"} onPick={setOwn} />
              <Steps items={walletSteps(worksWith(own, c) ? own : "other", c)} />
              <FeeNote view={view} chain={c} />
              {status}
            </>
          )}
        </>
      ),
      ready: true,
    }]
    : f.from === "exchange" ? [
      {
        title: "Which exchange do you use?",
        body: (
          <>
            <Pick label="Your exchange" options={EXCHANGES.map(({ id, label }) => ({ id: id as string, label }))} value={f.exchange} onPick={(exchange) => set({ exchange })} />
            <p>You need <strong>USDT or USDC</strong> there. Both are coins that stay at about $1, and Beast takes either. If you hold another coin, sell it for one of them first.</p>
          </>
        ),
        ready: Boolean(f.exchange),
      },
      ...sending,
    ]
    : [
      {
        title: "Open an exchange account",
        body: (
          <>
            <p>An exchange is where you turn your money into crypto. In Nigeria we suggest <strong>Quidax</strong>, because it is licensed by Nigeria's SEC and takes naira directly.</p>
            <Pick label="Where will you open one?" options={[{ id: "quidax", label: "Quidax (suggested)" }, { id: "bybit", label: "Bybit" }, { id: "other", label: "Another one" }]} value={f.exchange} onPick={(exchange) => set({ exchange })} />
            {f.exchange === "bybit" && p2p}
            <p>Sign up, then prove who you are with the ID it asks for. That can take from a few minutes to a day. Beast keeps your place here.</p>
            <p className="muted-caption text-xs">Beast is not paid by any exchange. Use one that is allowed where you live, and don't try to get around a block.</p>
            {visit}
          </>
        ),
        ready: Boolean(f.exchange),
      },
      {
        title: "Buy USDT",
        body: (
          <>
            <Steps items={[
              <>Add money to {shop}. {f.exchange === "quidax" ? "It shows you a bank account to transfer naira to." : "It shows you the ways you can pay."}</>,
              <>Buy <strong>USDT</strong>, a coin that stays at about $1. Buy a little over ${view.start_usd}, because sending it costs a small fee.</>,
            ]} />
            {f.exchange === "bybit" && p2p}
            {visit}
          </>
        ),
        ready: true,
      },
      ...sending,
    ];

  const at = Math.min(f.step, pages.length - 1);
  const page = pages[at];
  const last = at === pages.length - 1;
  return (
    <div className="space-y-4">
      <div>
        {pages.length > 1 && <p className="tnum text-xs text-slate-500 dark:text-slate-400">{at + 1} of {pages.length}</p>}
        <p className="text-base font-semibold">{page.title}</p>
      </div>
      {page.body}
      <div className="flex flex-wrap items-center gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
        <button type="button" className="btn-secondary" onClick={() => (at ? set({ step: at - 1 }) : go(null))}>Back</button>
        {!last && <button type="button" className="btn-primary" disabled={!page.ready} onClick={() => set({ step: at + 1 })}>{page.ready || !page.wait ? "Next" : page.wait}</button>}
        {at > 0 && !page.ready && !last && page.wait && <button type="button" className="min-h-10 text-sm font-semibold text-brand-700 dark:text-brand-300" onClick={() => set({ step: at + 1 })}>Skip the test</button>}
      </div>
    </div>
  );
}

function FundingStatus({ view, balance, chain: c, loading, busy, onCheck }: { view: WalletView; balance?: ChainBalance; chain: WalletChain; loading: boolean; busy: boolean; onCheck: () => void }) {
  const dollars = (balance?.usdc ?? 0) + (balance?.usdt ?? 0);
  const need = startFor(view, c.key);
  const enough = dollars >= need;
  const unread = !loading && (balance?.usdc == null || balance.native == null);
  return (
    <div className="rounded-control border border-slate-200 p-4 dark:border-slate-700" aria-live="polite">
      {loading ? <p className="muted-caption">Checking</p> : unread ? (
        <p className="muted-caption">{c.label} could not be read just now. It will be checked again shortly.</p>
      ) : (
        <p className="flex items-center gap-2 font-semibold">
          {dollars >= 1 && <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-brand-600 text-white"><Check size={12} aria-label="Arrived" /></span>}
          {dollars < 1 ? `Nothing has arrived on ${c.label} yet` : enough ? `$${dollars.toFixed(2)} is there. That is enough.` : `$${dollars.toFixed(2)} arrived. $${(need - dollars).toFixed(2)} to go.`}
        </p>
      )}
      <button type="button" className="btn-secondary mt-3 !px-4 !py-2 text-xs" disabled={busy} onClick={onCheck}>{busy ? "Checking" : "I sent it, check now"}</button>
      <p className="muted-caption mt-2 text-xs">It can take a few minutes, and exchanges can take longer. You can close the app: we send you a Telegram message when it arrives.</p>
    </div>
  );
}
