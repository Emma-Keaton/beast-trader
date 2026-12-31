import { useNavigate } from "react-router-dom";
import { useAppStore } from "../lib/store";
import { useTelegram } from "../hooks/useTelegram";
import { Menu, Bot, Wallet, ShieldAlert, TrendingUp, Settings } from "lucide-react";

export function Navbar() {
  const navigate = useNavigate();
  const { user, setError } = useAppStore();
  const { twa } = useTelegram();

  const chatId = user?.chat_id ?? (twa?.initDataUnsafe?.user?.id?.toString() ?? "");

  return (
    <div className="w-full border-b border-gunmetal bg-hull/80 backdrop-blur sticky top-0 z-50">
      <div className="flex items-center justify-between px-4 py-3">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-tealDeep flex items-center justify-center text-white font-display font-bold text-xl">
            B
          </div>
          <div>
            <h1 className="text-sm font-display font-bold text-ink leading-none">Beast-Trader</h1>
            <p className="text-[10px] text-fog leading-none">CEX + DEX Trading Bot</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => navigate("/wallet")}
            className="p-2 rounded-full bg-gunmetal hover:bg-tealDeep/20 text-ink transition-colors"
            title="Wallets"
          >
            <Wallet size={18} />
          </button>
          <button
            onClick={() => navigate("/settings")}
            className="p-2 rounded-full bg-gunmetal hover:bg-tealDeep/20 text-ink transition-colors"
            title="Settings"
          >
            <Settings size={18} />
          </button>
          {twa && (
            <button
              onClick={() => twa.MainButton.show()}
              className="p-2 rounded-full bg-gunmetal hover:bg-tealDeep/20 text-ink transition-colors"
              title="Expand"
            >
              <Menu size={18} />
            </button>
          )}
        </div>
      </div>

      <div className="px-4 py-2 border-b border-gunmetal/50">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-[11px] text-fog uppercase tracking-wider">Connected chat</p>
            <p className="text-xs font-mono text-ink truncate max-w-[200px]">
              {chatId ? `chat:${chatId}` : "not connected"}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
              user?.trading_mode === "live" ? "bg-bear/10 text-bear border border-bear/30" : "bg-bull/10 text-bull border border-bull/30"
            }`}>
              {user?.trading_mode === "live" ? "● LIVE" : "○ PAPER"}
            </span>
            <button
              onClick={() => navigate("/mode")}
              className="text-[11px] text-teal hover:text-tealDeep underline underline-offset-2"
            >
              Change mode
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
