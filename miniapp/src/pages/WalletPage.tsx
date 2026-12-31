import { useState } from "react";
import { useAppStore } from "../lib/store";
import { useTelegram } from "../hooks/useTelegram";
import { WalletSelector } from "../components/WalletSelector";
import { Phone, ShieldCheck, Key, Trash2 } from "lucide-react";

export function WalletPage() {
  const { wallets, addWallet, removeWallet, setError } = useAppStore();
  const { twa } = useTelegram();
  const [newAddress, setNewAddress] = useState("");
  const [selectedChain, setSelectedChain] = useState<"solana" | "ethereum">("solana");

  const handleAddManual = (wallet_type: "cex" | "dex") => {
    if (!newAddress.trim()) {
      setError("Please enter a wallet address");
      return;
    }
    const label = `${wallet_type.toUpperCase()} ${selectedChain.toUpperCase()}`;
    addWallet({ chain: selectedChain, label, wallet_type, address: newAddress.trim() });
    setNewAddress("");
    if (twa) twa.HapticFeedback.impactOccurred("success");
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-display font-bold text-ink">Wallets</h2>
        <p className="text-sm text-fog">Connect CEX exchanges or DEX self-custody wallets.</p>
      </div>

      <div className="card">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-sm font-semibold text-ink">Connected Wallets</h3>
        </div>
        {wallets.length === 0 ? (
          <div className="text-center py-8">
            <div className="w-12 h-12 rounded-full bg-gunmetal/50 flex items-center justify-center text-fog mx-auto mb-3">
              <Phone size={24} />
            </div>
            <p className="text-sm text-fog">No wallets connected yet</p>
          </div>
        ) : (
          <div className="space-y-3">
            {wallets.map((w) => (
              <div key={`${w.chain}-${w.address}`} className="flex items-center justify-between p-3 rounded-xl bg-hull border border-gunmetal">
                <div className="flex items-center gap-3">
                  <div className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold ${
                    w.wallet_type === "dex" ? "bg-tealDeep/20 text-teal" : "bg-hull border border-gunmetal text-ink"
                  }`}>
                    {w.wallet_type === "dex" ? "🦊" : "🏦"}
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-ink">{w.label}</div>
                    <div className="text-[10px] text-fog">{w.chain.toUpperCase()}</div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                    w.wallet_type === "cex" ? "bg-teal/10 text-teal border border-teal/30" : "bg-bull/10 text-bull border border-bull/30"
                  }`}>
                    {w.wallet_type}
                  </span>
                  <button
                    onClick={() => removeWallet(w.address)}
                    className="p-1.5 text-fog hover:text-bear transition-colors"
                    title="Remove"
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-sm font-semibold text-ink">Add Wallet Address</h3>
        </div>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <button
              onClick={() => setSelectedChain("solana")}
              className={`px-3 py-2 rounded-xl border text-xs font-medium transition-colors ${
                selectedChain === "solana"
                  ? "bg-tealDeep/20 text-teal border-teal/50"
                  : "bg-hull text-fog border-gunmetal"
              }`}
            >
              Solana
            </button>
            <button
              onClick={() => setSelectedChain("ethereum")}
              className={`px-3 py-2 rounded-xl border text-xs font-medium transition-colors ${
                selectedChain === "ethereum"
                  ? "bg-tealDeep/20 text-teal border-teal/50"
                  : "bg-hull text-fog border-gunmetal"
              }`}
            >
              Ethereum
            </button>
          </div>
          <div className="space-y-2">
            <label className="text-[10px] text-fog uppercase tracking-wider block mb-1">Wallet Address</label>
            <input
              className="input"
              placeholder="Paste wallet address…"
              value={newAddress}
              onChange={(e) => setNewAddress(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <button
              onClick={() => handleAddManual("dex")}
              className="btn-primary text-xs"
              disabled={!newAddress.trim()}
            >
              Add DEX Wallet
            </button>
            <button
              onClick={() => handleAddManual("cex")}
              className="btn-secondary text-xs"
              disabled={!newAddress.trim()}
            >
              Add CEX Exchange
            </button>
          </div>
        </div>
      </div>

      <div className="text-xs text-fog/60">
        💡 DEX: Open your wallet app (Phantom, MetaMask, Trust) then paste your address here. CEX: Get API keys from your exchange (see /apikeys).
      </div>
    </div>
  );
}
