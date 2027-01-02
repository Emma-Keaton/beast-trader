import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Bell, ArrowLeftRight, Bot, ChevronRight, CircleHelp, Gauge, KeyRound, ShieldCheck, Wallet, type LucideIcon } from "lucide-react";
import { api, type AiModelView } from "../../lib/api";
import { useAppState } from "../../lib/state";
import { PageHead } from "../../components/Section";
import { Card } from "../../components/ui";
import { FundsCard } from "../../components/Funds";
import { Help } from "../../components/Guide";

function Row({ to, icon: Icon, title, hint }: { to: string; icon: LucideIcon; title: string; hint: string }) {
  return (
    <Link to={to} className="flex min-h-16 items-center gap-4 px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/50">
      <Icon size={20} className="shrink-0 text-brand-600 dark:text-brand-300" />
      <span className="min-w-0 flex-1 text-sm">
        <span className="font-semibold">{title}</span>
        <span className="mt-0.5 block text-xs text-slate-500 dark:text-slate-400">{hint}</span>
      </span>
      <ChevronRight size={16} className="shrink-0 text-slate-400" />
    </Link>
  );
}

export default function Account() {
  const { mode, authority, wallet, admin } = useAppState();
  const [exchanges, setExchanges] = useState<string[] | null>(null);
  const [ai, setAi] = useState<AiModelView["connected"]>(null);
  useEffect(() => {
    api.aiModel().then((v) => setAi(v.connected)).catch(() => {});
    Promise.all([api.settings(), api.exchanges()])
      .then(([s, v]) => setExchanges(v.exchanges.filter((e) => s.exchanges?.[e.id]?.hasKey).map((e) => e.label)))
      .catch(() => {});
  }, []);

  return (
    <div className="animate-fade-up max-w-3xl space-y-6">
      <PageHead title="Account" />
      <section>
        <div className="mb-2 flex items-center gap-1"><h2 className="font-display text-lg font-bold">Your money</h2><Help topic="venue" /></div>
        <div className="mb-3"><FundsCard /></div>
        <Card className="divide-y divide-slate-200 overflow-hidden dark:divide-slate-800">
          <Row to="/account/exchanges" icon={KeyRound} title="Exchanges" hint={exchanges?.length ? `Connected: ${exchanges.join(", ")}` : "For well-known coins, on an account you already have"} />
          <Row to="/account/wallet" icon={Wallet} title="Beast wallet" hint={!wallet?.connected ? "One tap to create. Add money and let Beast trade" : !wallet.backup ? "Add your backup email" : wallet.care.waiting.length ? "We're getting your wallet ready" : "Ready"} />
          <Row to="/account/arbitrage" icon={ArrowLeftRight} title="Price gaps between exchanges" hint="Needs two exchanges. Practising for everyone until it's ready" />
        </Card>
        <p className="muted-caption mt-2 text-xs">You can use one, both, or neither. Practice needs neither.</p>
      </section>
      <section>
        <h2 className="mb-2 font-display text-lg font-bold">Your choices</h2>
        <Card className="divide-y divide-slate-200 overflow-hidden dark:divide-slate-800">
          <Row to="/account/rules" icon={ShieldCheck} title="Trading rules" hint={mode === "live" ? `Real money. ${authority === "auto" ? "Beast trades by itself" : "Beast asks you first"}` : "Practice money. Risk, limits and going live"} />
          <Row to="/account/ai" icon={Bot} title="AI model" hint={ai?.problem ? "Needs your attention" : ai?.model ? `Using ${ai.model}` : "Connect your own AI to suggest new strategies"} />
          <Row to="/account/app" icon={Bell} title="Alerts and currency" hint="Messages you get, and how prices are shown" />
          <Row to="/account/help" icon={CircleHelp} title="Help and tour" hint="Every feature explained in plain words" />
        </Card>
      </section>
      {admin && (
        <section>
          <h2 className="mb-2 font-display text-lg font-bold">Running the app</h2>
          <Card className="overflow-hidden"><Row to="/admin" icon={Gauge} title="Admin" hint="Stop or resume trading, jobs, users and activity" /></Card>
        </section>
      )}
    </div>
  );
}
