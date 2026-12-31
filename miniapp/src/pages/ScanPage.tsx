import { useState, useEffect } from "react";
import { ArrowUpRight, ArrowDownRight, ShieldCheck, Flame } from "lucide-react";

const MOCK_PERFORMERS = [
  { symbol: "SOL", chain: "solana", price: 142.50, change24h: 8.4, volume24h: 450_000_000, liquidity: 12_000_000, score: 92, whalePressure: 0.73 },
  { symbol: "BTC", chain: "cex", price: 67_230, change24h: 2.1, volume24h: 28_000_000_000, liquidity: 500_000_000, score: 88, whalePressure: 0.45 },
  { symbol: "ETH", chain: "ethereum", price: 3_450, change24h: -1.2, volume24h: 12_000_000_000, liquidity: 300_000_000, score: 76, whalePressure: -0.12 },
  { symbol: "BONK", chain: "solana", price: 0.000024, change24h: 15.6, volume24h: 85_000_000, liquidity: 4_500_000, score: 71, whalePressure: 0.82 },
  { symbol: "WIF", chain: "solana", price: 2.84, change24h: -4.3, volume24h: 65_000_000, liquidity: 8_200_000, score: 65, whalePressure: -0.31 },
  { symbol: "JUP", chain: "solana", price: 0.89, change24h: 3.2, volume24h: 42_000_000, liquidity: 15_000_000, score: 62, whalePressure: 0.18 },
];

export function ScanPage() {
  const [chainFilter, setChainFilter] = useState<string>("all");

  const filtered = chainFilter === "all"
    ? MOCK_PERFORMERS
    : MOCK_PERFORMERS.filter((p) => p.chain === chainFilter);

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-display font-bold text-ink">Top Performers</h2>
        <p className="text-sm text-fog">Ranked by whale pressure, volume, and momentum.</p>
      </div>

      <div className="flex gap-2 overflow-x-auto pb-2">
        <Chip selected={chainFilter === "all"} onClick={() => setChainFilter("all")}>All Chains</Chip>
        <Chip selected={chainFilter === "solana"} onClick={() => setChainFilter("solana")}>Solana</Chip>
        <Chip selected={chainFilter === "cex"} onClick={() => setChainFilter("cex")}>CEX</Chip>
        <Chip selected={chainFilter === "ethereum"} onClick={() => setChainFilter("ethereum")}>Ethereum</Chip>
      </div>

      <div className="card overflow-hidden">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-gunmetal">
              <th className="px-4 py-3 text-[10px] text-fog uppercase tracking-wider font-semibold">Token</th>
              <th className="px-4 py-3 text-[10px] text-fog uppercase tracking-wider font-semibold">Chain</th>
              <th className="px-4 py-3 text-[10px] text-fog uppercase tracking-wider font-semibold tnum text-right">Price</th>
              <th className="px-4 py-3 text-[10px] text-fog uppercase tracking-wider font-semibold tnum text-right">24h</th>
              <th className="px-4 py-3 text-[10px] text-fog uppercase tracking-wider font-semibold tnum text-right">Volume 24h</th>
              <th className="px-4 py-3 text-[10px] text-fog uppercase tracking-wider font-semibold tnum text-right">Whale Pressure</th>
              <th className="px-4 py-3 text-[10px] text-fog uppercase tracking-wider font-semibold tnum text-right">Score</th>
              <th className="px-4 py-3 text-[10px] text-fog uppercase tracking-wider font-semibold">Action</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((p) => (
              <tr key={`${p.symbol}-${p.chain}`} className="border-b border-gunmetal/50 hover:bg-hull/30 transition-colors">
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    <div className="w-6 h-6 rounded-full bg-hull flex items-center justify-center text-xs font-bold text-ink">{p.symbol[0]}</div>
                    <span className="text-sm font-semibold text-ink">{p.symbol}</span>
                  </div>
                </td>
                <td className="px-4 py-3 text-xs text-fog">{p.chain}</td>
                <td className="px-4 py-3 tnum text-sm text-ink text-right">${p.price.toLocaleString()}</td>
                <td className="px-4 py-3 tnum text-sm text-right">
                  <span className={`font-medium ${p.change24h >= 0 ? "text-bull" : "text-bear"}`}>
                    {p.change24h >= 0 ? "+" : ""}{p.change24h.toFixed(1)}%
                  </span>
                </td>
                <td className="px-4 py-3 tnum text-xs text-fog text-right">${(p.volume24h / 1e6).toFixed(1)}M</td>
                <td className="px-4 py-3 tnum text-sm text-right">
                  <div className="flex items-center gap-1">
                    {p.whalePressure >= 0 ? <ArrowUpRight size={12} className={p.whalePressure > 0.5 ? "text-bull" : "text-fog"} /> : <ArrowDownRight size={12} className="text-bear" />}
                    <span className={`${p.whalePressure > 0.5 ? "text-bull" : p.whalePressure < -0.5 ? "text-bear" : "text-fog"}`}>{(p.whalePressure * 100).toFixed(0)}%</span>
                  </div>
                </td>
                <td className="px-4 py-3 tnum text-sm font-bold text-ink text-right">{p.score}</td>
                <td className="px-4 py-3">
                  <button className="text-[10px] text-teal underline underline-offset-2 hover:text-tealDeep">Analyze</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="text-xs text-fog/60 mt-3">
        Whale pressure shows net buying pressure from tracked smart-money wallets over the last 24h.
        Data is for demonstration — connect live feeds via /apikeys.
      </div>
    </div>
  );
}

function Chip({ selected, children, onClick }: { selected: boolean; children: React.ReactNode; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
        selected
          ? "bg-tealDeep text-white border-tealDeep"
          : "bg-hull text-fog border-gunmetal hover:text-ink hover:border-teal/50"
      }`}
    >
      {children}
    </button>
  );
}
