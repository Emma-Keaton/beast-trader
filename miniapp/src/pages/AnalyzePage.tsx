import { useState } from "react";
import { Search, Zap, ShieldAlert, TrendingUp, TrendingDown } from "lucide-react";

export function AnalyzePage() {
  const [symbol, setSymbol] = useState("");
  const [analyzing, setAnalyzing] = useState(false);
  const [result, setResult] = useState<{ signal: "LONG" | "SHORT" | "HOLD"; confidence: number; reason: string; price: number; target: number; stop: number } | null>(null);

  const handleAnalyze = () => {
    if (!symbol.trim()) return;
    setAnalyzing(true);
    setResult(null);

    // Simulate analysis delay
    setTimeout(() => {
      const signal: "LONG" | "SHORT" | "HOLD" = Math.random() > 0.5 ? (Math.random() > 0.3 ? "LONG" : "SHORT") : "HOLD";
      const confidence = Math.round((0.55 + Math.random() * 0.4) * 100);
      const price = 100 + Math.random() * 1000;
      setResult({
        signal,
        confidence,
        reason: signal === "LONG"
          ? "Momentum and whale buying pressure align. Liquidity is deep enough for entry."
          : signal === "SHORT"
          ? "Downtrend detected with distribution from smart-money wallets."
          : "Conflicting signals — waiting for clearer direction.",
        price,
        target: price * (signal === "LONG" ? 1.025 : 0.975),
        stop: price * (signal === "LONG" ? 0.95 : 1.05),
      });
      setAnalyzing(false);
    }, 1200);
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-display font-bold text-ink">Analyze Token</h2>
        <p className="text-sm text-fog">AI-powered signal with whale-flow context.</p>
      </div>

      <div className="card">
        <div className="space-y-4">
          <div className="space-y-2">
            <label className="text-[10px] text-fog uppercase tracking-wider block">Symbol</label>
            <div className="relative">
              <Search size={16} className="absolute left-3 top-3 text-fog" />
              <input
                className="input pl-9"
                placeholder="e.g. SOL, BTC, ETH"
                value={symbol}
                onChange={(e) => setSymbol(e.target.value.toUpperCase())}
                onKeyDown={(e) => e.key === "Enter" && handleAnalyze()}
              />
            </div>
          </div>
          <button
            onClick={handleAnalyze}
            disabled={analyzing || !symbol.trim()}
            className="btn-primary w-full text-sm"
          >
            {analyzing ? "Analyzing…" : "Run Analysis"}
          </button>
        </div>
      </div>

      {result && (
        <div className="card p-4">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-semibold text-ink">Signal for {symbol.toUpperCase()}</h3>
              <p className="text-[10px] text-fog">Live market context • 24h horizon</p>
            </div>
            <div className={`px-3 py-1.5 rounded-full text-xs font-bold ${
              result.signal === "LONG" ? "bg-bull/10 text-bull border border-bull/30" :
              result.signal === "SHORT" ? "bg-bear/10 text-bear border border-bear/30" :
              "bg-fog/10 text-fog border border-fog/30"
            }`}>
              {result.signal}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 mb-4">
            <div className="p-3 rounded-xl bg-hull border border-gunmetal">
              <p className="text-[10px] text-fog uppercase">Confidence</p>
              <div className="text-2xl font-display font-bold text-ink tnum">{result.confidence}%</div>
              <div className="w-full bg-gunmetal/50 rounded-full h-1.5 mt-2 overflow-hidden">
                <div className="bg-tealDeep h-1.5 rounded-full" style={{ width: `${result.confidence}%` }} />
              </div>
            </div>
            <div className="p-3 rounded-xl bg-hull border border-gunmetal">
              <p className="text-[10px] text-fog uppercase">Current Price</p>
              <div className="text-2xl font-display font-bold text-ink tnum">${result.price.toFixed(2)}</div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 mb-4">
            <LevelBox label="Target" value={result.target.toFixed(2)} color="#22C55E" />
            <LevelBox label="Stop Loss" value={result.stop.toFixed(2)} color="#EF4444" />
            <LevelBox label="Expected Move" value={`${((result.target / result.price - 1) * 100).toFixed(1)}%`} color="#F59E0B" />
          </div>

          <div className="p-3 rounded-lg bg-hull border border-gunmetal/50">
            <p className="text-[10px] text-fog uppercase mb-1">Reasoning</p>
            <p className="text-sm text-ink">{result.reason}</p>
          </div>

          <div className="mt-4 flex gap-3">
            <button className="flex-1 btn-secondary text-sm" onClick={() => {}}>
              <ShieldAlert size={16} className="mr-1" /> Paper Trade
            </button>
            <button className="flex-1 btn-primary text-sm" onClick={() => {}}>
              <Zap size={16} className="mr-1" /> Execute
            </button>
          </div>
        </div>
      )}

      {!result && !analyzing && (
        <div className="card p-8 text-center">
          <ShieldAlert size={48} className="mx-auto text-gunmetal mb-3" />
          <h3 className="text-sm font-semibold text-ink">No analysis yet</h3>
          <p className="text-sm text-fog mt-1">Enter a token symbol to get a signal with confidence, target, and stop levels.</p>
        </div>
      )}
    </div>
  );
}

function LevelBox({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <div className="p-3 rounded-xl bg-hull border border-gunmetal">
      <p className="text-[10px] text-fog uppercase">{label}</p>
      <div className={`text-sm font-bold tnum ${color === "#22C55E" ? "text-bull" : color === "#EF4444" ? "text-bear" : "text-gold"}`}>
        {value}
      </div>
    </div>
  );
}
