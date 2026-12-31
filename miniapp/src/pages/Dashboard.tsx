import { useAppStore } from "../lib/store";
import { useTelegram } from "../hooks/useTelegram";
import { WalletSelector } from "../components/WalletSelector";
import { TrendingUp, TrendingDown, Activity, ShieldAlert } from "lucide-react";

export function Dashboard() {
  const { user, wallets, watchlist, settings } = useAppStore();
  const { twa } = useTelegram();

  const dexWallets = wallets.filter((w) => w.wallet_type === "dex");
  const cexWallets = wallets.filter((w) => w.wallet_type === "cex");

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-display font-bold text-ink">Dashboard</h2>
        <p className="text-sm text-fog">
          Your trading overview. Paper mode is active — no real money at risk.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard
          label="Connected Wallets"
          value={wallets.length}
          sub={`${dexWallets.length} DEX • ${cexWallets.length} CEX`}
          icon={<ShieldAlert size={20} color="#14B8A6" />}
        />
        <StatCard
          label="Watchlist"
          value={watchlist.length}
          sub="Tokens tracked"
          icon={<Activity size={20} color="#14B8A6" />}
        />
        <StatCard
          label="Mode"
          value={user?.trading_mode === "live" ? "LIVE" : "PAPER"}
          sub={user?.trading_mode === "live" ? "Real money" : "Simulated"}
          icon={<ShieldAlert size={20} color={user?.trading_mode === "live" ? "#EF4444" : "#22C55E"} />}
        />
        <StatCard
          label="Signals"
          value="—"
          sub="Waiting for data"
          icon={<TrendingUp size={20} color="#F59E0B" />}
        />
      </div>

      <div className="card">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-sm font-semibold text-ink">Wallet Connection</h3>
        </div>
        <WalletSelector />
      </div>

      <div className="card">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-semibold text-ink">Quick Start</h3>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <QuickAction
            icon={<TrendingUp size={18} color="#14B8A6" />}
            label="Scan Markets"
            desc="Top performers by chain"
            onClick={() => {}}
          />
          <QuickAction
            icon={<Activity size={18} color="#8B5CF6" />}
            label="Analyze Token"
            desc="AI signal & forecast"
            onClick={() => {}}
          />
          <QuickAction
            icon={<ShieldAlert size={18} color="#F59E0B" />}
            label="Set Mode"
            desc="Paper ↔ Live toggle"
            onClick={() => {}}
          />
        </div>
      </div>

      <div className="text-xs text-fog/60 mt-4">
        {twa ? "Running inside Telegram Mini App" : "Running in browser (dev mode)"}
      </div>
    </div>
  );
}

function StatCard({ label, value, sub, icon }: { label: string; value: string | number; sub: string; icon: React.ReactNode }) {
  return (
    <div className="card p-4">
      <div className="flex items-center justify-between mb-2">
        <p className="text-[10px] text-fog uppercase tracking-wider">{label}</p>
        <div className="w-7 h-7 rounded bg-hull flex items-center justify-center text-teal">{icon}</div>
      </div>
      <div className="text-2xl font-display font-bold text-ink tnum">{value}</div>
      <p className="text-[10px] text-fog">{sub}</p>
    </div>
  );
}

function QuickAction({ icon, label, desc, onClick }: { icon: React.ReactNode; label: string; desc: string; onClick: () => void }) {
  return (
    <div className="p-3 rounded-xl bg-hull border border-gunmetal cursor-pointer hover:bg-hull/80 transition-colors">
      <div className="w-8 h-8 rounded-lg bg-tealDeep/10 flex items-center justify-center text-teal mb-2">{icon}</div>
      <p className="text-sm font-semibold text-ink">{label}</p>
      <p className="text-[10px] text-fog">{desc}</p>
    </div>
  );
}
