import { useState } from "react";
import { ExternalLink } from "lucide-react";
import { api, type WalletView } from "../lib/api";
import { useToast } from "../components/Toast";
import { ConfirmModal } from "../components/ui";
import { Help } from "../components/Guide";
import { shortAddr } from "../lib/format";
import { WALLET_APPS } from "./ownWallet";

type Props = { view: WalletView; reload: () => Promise<void> };
const money = (n: number | null) => (n === null ? "not known" : `$${n.toFixed(2)}`);

/** The person's own wallet, linked with one approval. Money stays there until a trade needs it. */
export function LinkWallet({ view, reload }: Props) {
  const toast = useToast();
  const [chain, setChain] = useState("solana");
  const [cap, setCap] = useState("50");
  const [pass, setPass] = useState<{ url: string; chain: string; removing: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [dropping, setDropping] = useState("");
  const usd = Number(cap);
  const ok = cap !== "" && usd >= view.linkCap.min && usd <= view.linkCap.max;
  const c = view.chains.find((x) => x.key === chain) ?? view.chains[0];

  async function start(key: string, amount: number) {
    setBusy(true);
    try {
      const { token } = await api.startLink(key, amount);
      setPass({ url: `${window.location.origin}/link/${token}`, chain: key, removing: amount === 0 });
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function drop() {
    setBusy(true);
    try {
      await api.unlinkWallet(dropping);
      await reload();
      // Beast has stopped, but the chain still remembers the allowance until its owner removes it.
      await start(dropping, 0).catch(() => {});
      toast("info", "Beast has stopped using that wallet");
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setDropping("");
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {view.linked.length > 0 && (
        <ul className="divide-y divide-slate-200 rounded-control border border-slate-200 px-4 dark:divide-slate-800 dark:border-slate-700">
          {view.linked.map((l) => (
            <li key={l.chain} className="flex items-start justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="font-semibold">{l.label} <span className="font-mono text-xs font-normal">{shortAddr(l.address)}</span></p>
                <p className="muted-caption text-xs">{l.usdc === null ? "Could not be read just now." : `${money(l.usdc)} in it. Beast may still use ${money(l.allowed_usd)}.`}</p>
                {l.allowed_usd !== null && l.allowed_usd < 5 && <p className="text-xs text-amber-700 dark:text-amber-300">The allowance is used up. Link it again to go on.</p>}
              </div>
              <button type="button" className="btn-secondary shrink-0 !px-4 !py-2 text-xs" disabled={busy} onClick={() => setDropping(l.chain)}>Unlink</button>
            </li>
          ))}
        </ul>
      )}

      {pass ? (
        <div className="space-y-3 rounded-control border border-brand-500 p-4">
          <p className="font-semibold">{pass.removing ? "One last step: remove the allowance" : "Now open it in your wallet"}</p>
          <p>{pass.removing ? "Beast no longer uses that wallet. To take the allowance off the network too, approve once more in the same wallet." : "Choose the app that holds your money. This page opens inside it, and you approve there."}</p>
          <div className="flex flex-wrap gap-2">
            {WALLET_APPS.filter((w) => w.works(pass.chain)).map((w) => <a key={w.id} className="btn-primary" href={w.open(pass.url)} target="_blank" rel="noreferrer">{w.name} <ExternalLink size={14} /></a>)}
          </div>
          <button type="button" className="btn-secondary" onClick={() => void navigator.clipboard.writeText(pass.url).then(() => toast("success", "Copied. Open it in the browser where your wallet extension is.")).catch(() => toast("error", "Copying is blocked here."))}>Copy the link for my computer</button>
          <p className="text-xs">The link works for 15 minutes. Don't send it to anyone.</p>
          <div className="flex flex-wrap gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
            <button type="button" className="btn-secondary !px-4 !py-2 text-xs" onClick={() => { void reload(); setPass(null); }}>{pass.removing ? "Done" : "I approved it"}</button>
            {!pass.removing && <button type="button" className="btn-secondary !px-4 !py-2 text-xs" onClick={() => setPass(null)}>Cancel</button>}
          </div>
        </div>
      ) : (
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void start(c.key, usd); }}>
          <p>Keep your money in Phantom, MetaMask or another wallet. You approve once there, and Beast takes only what each trade needs, up to your limit.</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="link-chain" className="field-label">Which network is your USDC on?</label>
              <select id="link-chain" className="input" value={c.key} onChange={(e) => setChain(e.target.value)}>{view.chains.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</select>
            </div>
            <div>
              <label htmlFor="link-cap" className="field-label">Most Beast may use, in dollars</label>
              <input id="link-cap" className="input tnum" inputMode="decimal" autoComplete="off" value={cap} onChange={(e) => setCap(e.target.value.replace(/[^\d.]/g, ""))} />
            </div>
          </div>
          <p className={cap && !ok ? "text-red-700 dark:text-red-300" : "muted-caption text-xs"}>From ${view.linkCap.min} to ${view.linkCap.max.toLocaleString("en-US")}. It is a total, not a daily amount. What a trade earns stays in your trading wallet.</p>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <button type="submit" className="btn-primary" disabled={busy || !ok}>{busy ? "Preparing" : "Link my wallet"}</button>
            <Help topic="link" label="How does this work?" />
          </div>
        </form>
      )}

      <ConfirmModal open={Boolean(dropping)} title="Unlink this wallet?" confirmLabel="Unlink" cancelLabel="Keep it" busy={busy} onCancel={() => setDropping("")} onConfirm={() => void drop()}
        body={<p>Beast stops using it at once. Coins already bought stay in your trading wallet and are still watched.</p>} />
    </div>
  );
}
