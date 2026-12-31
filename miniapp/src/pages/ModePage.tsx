import { useState } from "react";
import { useAppStore } from "../lib/store";
import { useTelegram } from "../hooks/useTelegram";
import { api } from "../lib/api";
import { ShieldAlert, Zap, Moon, Sun } from "lucide-react";

export function ModePage() {
  const { user, setMode, setError } = useAppStore();
  const { twa } = useTelegram();
  const [saving, setSaving] = useState(false);

  const currentMode = user?.trading_mode ?? "paper";

  const handleSwitch = async (mode: "paper" | "live") => {
    setSaving(true);
    try {
      const chatId = user?.chat_id ?? twa?.initDataUnsafe?.user?.id?.toString();
      if (chatId) {
        await api.setMode(chatId, mode);
      }
      setMode(mode);
      if (twa) twa.HapticFeedback.impactOccurred("light");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to switch mode");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-display font-bold text-ink">Trading Mode</h2>
        <p className="text-sm text-fog">Paper is the default and safe direction. Live requires explicit confirmation.</p>
      </div>

      <div className="card p-5">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h3 className="text-sm font-semibold text-ink">Current Mode</h3>
            <p className="text-sm text-fog">All orders are scoped to this chat</p>
          </div>
          <div className={`px-3 py-1 rounded-full text-xs font-bold ${
            currentMode === "live" ? "bg-bear/10 text-bear border border-bear/30" : "bg-bull/10 text-bull border border-bull/30"
          }`}>
            {currentMode === "live" ? "🔴 LIVE" : "🟢 PAPER"}
          </div>
        </div>

        <div className="space-y-4">
          <ModeTile
            mode="paper"
            active={currentMode === "paper"}
            icon={<Moon size={20} color="#94A3B8" />}
            title="Paper Trading"
            desc="Simulated fills at market price with fees and slippage. No real money at risk. Safe to experiment."
            onClick={() => handleSwitch("paper")}
          />
          <ModeTile
            mode="live"
            active={currentMode === "live"}
            icon={<Sun size={20} color="#F59E0B" />}
            title="Live Trading"
            desc="Real orders sent to connected venues. Requires readiness checks and explicit confirmation."
            onClick={() => handleSwitch("live")}
          />
        </div>

        {currentMode === "live" && (
          <div className="mt-5 p-3 rounded-lg bg-bear/10 border border-bear/30">
            <div className="flex items-start gap-2">
              <ShieldAlert size={16} className="text-bear mt-0.5" />
              <div>
                <p className="text-sm text-bear font-medium">Real money is at risk</p>
                <p className="text-xs text-fog/80 mt-1">
                  Live trading sends real orders to connected CEX/DEX venues. Only switch on after you've verified your wallet connection and risk limits.
                </p>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="text-xs text-fog/60">
        Mode changes are saved per chat. Paper → Live requires a connected wallet/exchange and risk limits configured.
      </div>
    </div>
  );
}

function ModeTile({ mode, active, icon, title, desc, onClick }: { mode: "paper" | "live"; active: boolean; icon: React.ReactNode; title: string; desc: string; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={`flex items-center justify-between p-4 rounded-xl border transition-all ${
        active
          ? "bg-tealDeep/10 border-tealDeep/50"
          : "bg-hull border-gunmetal hover:border-teal/50 hover:bg-hull/80"
      }`}
    >
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 rounded-lg flex items-center justify-center text-teal bg-tealDeep/20">
          {icon}
        </div>
        <div>
          <div className="text-sm font-semibold text-ink">{title}</div>
          <div className="text-[10px] text-fog">{desc}</div>
        </div>
      </div>
      {active ? (
        <div className="w-5 h-5 rounded-full bg-tealDeep flex items-center justify-center">
          <Zap size={14} className="text-white" />
        </div>
      ) : (
        <div className="w-5 h-5 rounded-full border border-gunmetal" />
      )}
    </button>
  );
}
