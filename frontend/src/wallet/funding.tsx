// Fixed lists of steps: `Steps` keys them by position.
/* oxlint-disable react/jsx-key */
import { useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import { renderSVG } from "uqr";
import type { WalletChain } from "../lib/api";
import { Steps } from "../components/Guide";
import { cx } from "../components/ui";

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

const SOURCES = [
  { id: "phantom", label: "Phantom" },
  { id: "solflare", label: "Solflare" },
  { id: "metamask", label: "MetaMask" },
  { id: "trust", label: "Trust Wallet" },
  { id: "exchange", label: "An exchange" },
] as const;
type Source = (typeof SOURCES)[number]["id"];

/** Networks each wallet can send from. Solflare is Solana only. */
const worksWith = (s: Source, c: WalletChain) =>
  s === "solflare" ? c.kind === "solana" : s === "phantom" ? ["solana", "base", "ethereum", "polygon"].includes(c.key) : true;

function stepsFor(s: Source, c: WalletChain): ReactNode[] {
  const paste = <>Paste the address you copied above. Check that the first and last four characters match.</>;
  const test = <>Enter a small amount first, such as $5, and confirm. When it appears here, send the rest.</>;
  const fee = <>Do the same again with a little <strong>{c.native}</strong> (about {c.minNative * 3} is plenty) to cover network fees.</>;
  const net = <strong>{c.label}</strong>;
  switch (s) {
    case "phantom":
      return [<>Open Phantom and tap <strong>Send</strong>.</>, <>Choose <strong>USDC</strong> on {net}. Phantom shows the network on the coin's icon.</>, paste, test, fee];
    case "solflare":
      return [<>Open Solflare and tap <strong>Send</strong>.</>, <>Choose <strong>USDC</strong>.</>, paste, test, fee];
    case "metamask":
      return [<>Open MetaMask and switch the network to {net}.</>, <>Tap <strong>Send</strong> and choose <strong>USDC</strong>.</>, paste, test, fee];
    case "trust":
      return [<>Open Trust Wallet and tap <strong>Send</strong>.</>, <>Search for <strong>USDC</strong> and pick the one labelled {net}.</>, paste, test, fee];
    case "exchange":
      return [
        <>In your exchange, open <strong>Withdraw</strong> and choose <strong>USDC</strong>.</>,
        paste,
        <>Set the network to {net}. This is the step that matters most: any other network can lose the money.</>,
        <>If it asks for a memo or tag, leave it empty.</>,
        test,
        fee,
      ];
  }
}

export function FundingGuide({ chains, solana, evm, chain, onChain }: { chains: WalletChain[]; solana: string; evm: string; chain: string; onChain: (key: string) => void }) {
  const c = chains.find((x) => x.key === chain) ?? chains[0];
  const [picked, setPicked] = useState<Source>("phantom");
  const options = SOURCES.filter((s) => worksWith(s.id, c));
  const source = options.some((s) => s.id === picked) ? picked : options[0].id;
  const address = c.kind === "solana" ? solana : evm;

  return (
    <div className="space-y-5">
      <p className="rounded-control bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">Only add what you can afford to lose. If you let Beast trade by itself, it can use all the USDC here, on every chain you fund, up to your limits.</p>
      <div>
        <label htmlFor="fund-chain" className="field-label">Which network do you want to trade on?</label>
        <select id="fund-chain" className="input" value={c.key} onChange={(e) => onChain(e.target.value)}>
          {chains.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
        </select>
        <p className="muted-caption mt-1.5 text-xs">
          {c.key === "ethereum" ? "Fees on Ethereum can cost more than a small trade earns. Solana and Base are much cheaper." : "Not sure? Solana and Base have low fees and plenty of coins."}
        </p>
      </div>

      <div>
        <p className="field-label">Your trading wallet's {c.label} address</p>
        <CopyAddress address={address} />
        <details className="mt-2">
          <summary className="cursor-pointer py-1 text-sm font-medium text-brand-600 dark:text-brand-300">Show a code to scan from another phone</summary>
          <div className="mt-2 w-44 rounded-control bg-white p-2" role="img" aria-label={`Code for ${address}`} dangerouslySetInnerHTML={{ __html: renderSVG(address) }} />
        </details>
        {c.kind === "evm" && <p className="muted-caption mt-2 text-xs">This address is the same on every network except Solana, so check the network each time you send.</p>}
      </div>

      <div>
        <p className="field-label">Where is your money now?</p>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Where is your money now?">
          {options.map((s) => (
            <button key={s.id} type="button" aria-pressed={s.id === source} onClick={() => setPicked(s.id)}
              className={cx("min-h-10 rounded-control border px-3 text-sm", s.id === source ? "border-brand-500 bg-brand-500/10 font-semibold text-brand-700 dark:text-brand-300" : "border-slate-300 dark:border-slate-700")}>
              {s.label}
            </button>
          ))}
        </div>
        <div className="mt-4 text-sm"><Steps items={stepsFor(source, c)} /></div>
      </div>
    </div>
  );
}
