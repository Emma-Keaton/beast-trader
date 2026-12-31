import { useEffect, useState, type FormEvent } from "react";
import { api, type DeviceSettings } from "../../lib/api";
import { PageHead } from "../../components/Section";
import { Help } from "../../components/Guide";
import { useToast } from "../../components/Toast";
import { Card, ConfirmModal, SkeletonRows } from "../../components/ui";

type Venue = { id: string; label: string; note?: string; needsPassphrase?: boolean };
type Keys = { apiKey: string; apiSecret: string; passphrase: string };
const EMPTY: Keys = { apiKey: "", apiSecret: "", passphrase: "" };

/** Exchange accounts, connected with a key that can trade but never withdraw. */
export default function Exchanges() {
  const toast = useToast();
  const [venues, setVenues] = useState<Venue[] | null>(null);
  const [s, setS] = useState<DeviceSettings>({});
  const [error, setError] = useState("");
  const [open, setOpen] = useState("");
  // Typed keys stay here only until they are saved, and are never shown again.
  const [keys, setKeys] = useState<Keys>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<Venue | null>(null);

  useEffect(() => {
    Promise.all([api.exchanges(), api.settings()]).then(([v, set]) => { setVenues(v.exchanges); setS(set); }).catch((e: Error) => setError(e.message));
  }, []);

  const has = (id: string) => Boolean(s.exchanges?.[id]?.hasKey && s.exchanges?.[id]?.hasSecret);
  const connected = (venues ?? []).filter((v) => has(v.id));

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const connect = (e: FormEvent, v: Venue) => {
    e.preventDefault();
    void run(async () => {
      setS(await api.saveSettings({ exchanges: { [v.id]: { apiKey: keys.apiKey.trim(), apiSecret: keys.apiSecret.trim(), ...(keys.passphrase ? { passphrase: keys.passphrase } : {}) } } }));
      setKeys(EMPTY);
      setOpen("");
      const c = await api.checkExchange(v.id);
      if (!c.ok) toast("error", `Saved, but ${v.label} did not accept this key. Check it and try again.`);
      else if (c.can_withdraw) toast("error", `${v.label} is connected, but this key can also withdraw your money. Make a new key with withdrawals switched off.`);
      else toast("success", `${v.label} is connected and accepts the key`);
    });
  };

  return (
    <div className="animate-fade-up max-w-3xl space-y-5">
      <PageHead id="exchanges" back={{ to: "/account", label: "Account" }} title="Exchanges" intro="Trade well-known coins on an account you already have. You only need this for real money." />
      <Help topic="exchange" label="How to make a key, step by step" />
      {error && <p role="alert" className="rounded-control bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">{error}</p>}

      {connected.length > 1 && (
        <Card className="p-4">
          <label htmlFor="main-exchange" className="field-label">Trade on</label>
          <select id="main-exchange" className="input" value={s.exchange_id ?? ""} disabled={busy} onChange={(e) => { const id = e.target.value; void run(async () => setS(await api.saveSettings({ exchange_id: id }))); }}>
            {connected.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
          </select>
        </Card>
      )}

      {!venues ? (error ? null : <SkeletonRows n={4} h="h-16" />) : (
        <Card className="divide-y divide-slate-200 dark:divide-slate-800">
          {venues.map((v) => (
            <div key={v.id} className="px-4 py-3">
              <div className="flex min-h-11 items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold">{v.label}</p>
                  {has(v.id) && <p className="text-xs font-semibold text-green-700 dark:text-green-400">{connected.length > 1 && s.exchange_id === v.id ? "Connected, trading here" : "Connected"}</p>}
                </div>
                <div className="flex shrink-0 gap-2">
                  {has(v.id) && <button type="button" className="btn-secondary !px-4" disabled={busy} onClick={() => setRemoving(v)}>Disconnect</button>}
                  <button type="button" aria-expanded={open === v.id} className="btn-secondary !px-4" onClick={() => { setKeys(EMPTY); setOpen(open === v.id ? "" : v.id); }}>{open === v.id ? "Cancel" : has(v.id) ? "Change key" : "Connect"}</button>
                </div>
              </div>
              {open === v.id && (
                <form className="mt-3 space-y-3" onSubmit={(e) => connect(e, v)}>
                  {v.note && <p className="text-xs text-slate-500 dark:text-slate-400">{v.note}</p>}
                  <p className="rounded-control bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">Make sure withdrawals are switched off for this key.</p>
                  {([["apiKey", "API key"], ["apiSecret", "API secret"], ...(v.needsPassphrase ? [["passphrase", "Passphrase"]] : [])] as [keyof Keys, string][]).map(([k, label]) => (
                    <div key={k}>
                      <label htmlFor={`${v.id}-${k}`} className="field-label">{label}</label>
                      <input id={`${v.id}-${k}`} type="password" autoComplete="off" spellCheck={false} className="input" value={keys[k]} onChange={(e) => setKeys({ ...keys, [k]: e.target.value })} />
                    </div>
                  ))}
                  <button type="submit" className="btn-primary" disabled={busy || !keys.apiKey.trim() || !keys.apiSecret.trim()}>{busy ? "Saving" : "Connect"}</button>
                </form>
              )}
            </div>
          ))}
        </Card>
      )}
      <p className="muted-caption text-xs">Keys are encrypted before they are stored and are never shown again.</p>

      <ConfirmModal
        open={Boolean(removing)}
        title={`Disconnect ${removing?.label}?`}
        body={<p>Beast forgets the key and can no longer trade there. Coins it bought stay on your exchange, and you would have to sell those yourself.</p>}
        confirmLabel="Disconnect"
        cancelLabel="Keep it"
        busy={busy}
        onCancel={() => setRemoving(null)}
        onConfirm={() => void run(async () => {
          const r = await api.disconnectExchange(removing!.id);
          setS(r.settings);
          toast("info", r.open_positions ? `Disconnected. ${r.open_positions} open ${r.open_positions === 1 ? "trade is" : "trades are"} now yours to sell.` : "Disconnected");
          setRemoving(null);
        })}
      />
    </div>
  );
}
