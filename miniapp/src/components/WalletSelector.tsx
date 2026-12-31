import { useState } from "react";
import { useAppStore } from "../lib/store";
import { useTelegram } from "../hooks/useTelegram";
import { Zap } from "lucide-react";

const DEX_WALLETS = [
  { name: "Phantom", chain: "solana", scheme: "phantom-app://" },
  { name: "Solflare", chain: "solana", scheme: "solflare://" },
  { name: "MetaMask", chain: "ethereum", scheme: "metamask://" },
  { name: "Trust Wallet", chain: "multi", scheme: "trust://" },
] as const;

const CEX_VENUES = [
  { id: "binance", label: "Binance", note: "Spot • API key + secret" },
  { id: "coinbase", label: "Coinbase", note: "Spot • API key + secret" },
  { id: "bybit", label: "Bybit", note: "Spot • API key + secret" },
  { id: "okx", label: "OKX", note: "Spot • API key + secret + passphrase" },
] as const;

interface WalletSelectorProps {
  onAddWallet?: (wallet: {
    chain: string;
    label: string;
    wallet_type: "cex" | "dex";
    address: string;
    has_api_key?: boolean;
  }) => void;
}

export function WalletSelector({ onAddWallet }: WalletSelectorProps) {
  const { wallets, addWallet } = useAppStore();
  const { twa } = useTelegram();
  const [tab, setTab] = useState<"cex" | "dex">("dex");

  const handleAddWallet = (wallet: {
    chain: string;
    label: string;
    wallet_type: "cex" | "dex";
    address: string;
    has_api_key?: boolean;
  }) => {
    addWallet(wallet);
    onAddWallet?.(wallet);
  };

  return (
    <div className="space-y-4">
      <div className="flex gap-2 p-1 rounded-xl bg-gunmetal/50 border border-gunmetal">
        <button
          onClick={() => setTab("dex")}
          className={`flex-1 py-2 rounded-lg text-xs font-medium transition-colors ${
            tab === "dex"
              ? "bg-tealDeep text-white shadow-[0_0_12px_rgb(13_148_136/_0.4)]"
              : "text-fog hover:text-ink"
          }`}
        >
          🦊 DEX Wallet
        </button>
        <button
          onClick={() => setTab("cex")}
          className={`flex-1 py-2 rounded-lg text-xs font-medium transition-colors ${
            tab === "cex"
              ? "bg-tealDeep text-white shadow-[0_0_12px_rgb(13_148_136/_0.4)]"
              : "text-fog hover:text-ink"
          }`}
        >
          🏦 CEX Exchange
        </button>
      </div>
      {tab === "dex" ? (
        <>
          <div className="space-y-2">
            <p className="text-[11px] text-fog uppercase tracking-wider mb-1">Self-Custody Wallet</p>
            <p className="text-xs text-fog/80">You hold the private keys. The bot builds an unsigned transaction and opens your wallet app to sign.</p>
          </div>
          <div className="space-y-2">
            {DEX_WALLETS.map((w) => {
              const installed = wallets.some((wallet) => wallet.chain === w.chain && wallet.wallet_type === "dex");
              return (
                <div key={w.name} onClick={() => { if (twa) twa.HapticFeedback.impactOccurred("light"); if (w.scheme) window.location.href = w.scheme; }}
                  className={`flex items-center justify-between p-3 rounded-xl border transition-all ${installed ? "bg-bull/5 border-bull/30" : "bg-hull border-gunmetal hover:border-teal/50"}`}>
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-lg bg-tealDeep/20 flex items-center justify-center text-teal"><Zap size={16} /></div>
                    <div><div className="text-sm font-semibold text-ink">{w.name}</div><div className="text-[10px] text-fog">{w.chain.toUpperCase()}</div></div>
                  </div>
                  <span className="text-[10px]">{installed ? (<span className="bg-bull/10 text-bull px-2 py-0.5 rounded-full">Connected</span>) : (<span className="text-teal">Open app →</span>)}</span>
                </div>
              );
            })}
          </div>
        </>
      ) : (
        <>
          <div className="space-y-2">
            <p className="text-[11px] text-fog uppercase tracking-wider mb-1">Centralized Exchange</p>
            <p className="text-xs text-fog/80">The exchange holds your funds. You connect via API keys — the bot can place spot trades for you. Keep withdrawals DISABLED.</p>
          </div>
          <div className="space-y-2">
            {CEX_VENUES.map((v) => {
              const connected = wallets.some((wallet) => wallet.chain === v.id && wallet.wallet_type === "cex");
              return (
                <div key={v.id} className={`flex items-center justify-between p-3 rounded-xl border transition-all ${connected ? "bg-hull border-teal/50" : "bg-hull border-gunmetal hover:border-teal/50"}`}>
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-lg bg-gunmetal flex items-center justify-center text-ink">📱</div>
                    <div><div className="text-sm font-semibold text-ink">{v.label}</div><div className="text-[10px] text-fog">{v.note}</div></div>
                  </div>
                  <span className={`text-[11px] font-medium transition-colors ${connected ? "text-bull" : "text-teal"}`}>{connected ? "Connected" : "Connect"}</span>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
