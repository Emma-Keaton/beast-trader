import { useEffect, useState } from "react";
import { api, inTelegram, type SignalPrefs } from "../../lib/api";
import { CURRENCIES, type Currency } from "../../lib/currency";
import { useCurrency } from "../../lib/CurrencyContext";
import { PageHead, Switch } from "../../components/Section";
import { useToast } from "../../components/Toast";
import { Card } from "../../components/ui";

const ALERTS = [
  ["notify_trades", "Purchases, sales and results"],
  ["notify_signals", "New tips from your sources"],
  ["notify_whales", "Big money moves"],
  ["notify_daily", "A summary once a day"],
] as const;

export default function AppSettings() {
  const toast = useToast();
  const { currency, setCurrency, rate, live } = useCurrency();
  const [prefs, setPrefs] = useState<SignalPrefs | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.signalPrefs().then(setPrefs).catch(() => {});
  }, []);

  async function save(patch: Partial<SignalPrefs>) {
    setBusy(true);
    try {
      setPrefs(await api.saveSignalPrefs(patch));
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="animate-fade-up max-w-3xl space-y-5">
      <PageHead id="alerts" back={{ to: "/account", label: "Account" }} title="Alerts and currency" />
      <Card className="p-5">
        <h2 className="font-display font-bold">Telegram messages</h2>
        {inTelegram ? (
          prefs && <div className="mt-2 divide-y divide-slate-200 dark:divide-slate-800">{ALERTS.map(([key, label]) => <div key={key} className="py-1"><Switch title={label} checked={prefs[key]} disabled={busy} onChange={(on) => void save({ [key]: on })} /></div>)}</div>
        ) : (
          <p className="muted-caption mt-1">Open Beast Trader from its Telegram bot to get messages about your trades.</p>
        )}
      </Card>
      <Card className="p-5">
        <label htmlFor="currency" className="font-display font-bold">Show prices in</label>
        <select id="currency" className="input mt-3" value={currency} onChange={(e) => setCurrency(e.target.value as Currency)}>
          {CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.label} ({c.symbol})</option>)}
        </select>
        <p className="muted-caption mt-3 text-xs">
          {!live ? "We can't get exchange rates right now, so prices are shown in dollars." : currency === "USD" ? "Trades are always worked out in dollars." : `1 US dollar is about ${rate.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${currency}. Trades and limits are always worked out in dollars, and your bank's rate will differ a little.`}
        </p>
      </Card>
    </div>
  );
}
