export function APIKeysPage() {
  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-display font-bold text-ink">API Keys — Where to Get Them</h2>
        <p className="text-sm text-fog">
          Step-by-step for connecting exchanges. Keys are encrypted at rest, never echoed back.
        </p>
      </div>

      <div className="space-y-5">
        <KeyCard
          name="Binance"
          url="https://www.binance.com/en/my/api-management"
          steps={[
            "Log in → API Management",
            "Create API → name it \"beast-trader-bot\"",
            "Enable: Spot Trading",
            "Disable: Withdrawals ⚠️",
            "Copy API Key + Secret → paste into bot",
          ]}
        />
        <KeyCard
          name="Coinbase"
          url="https://advanced.trade.coinbase.com/settings/api"
          steps={[
            "Go to Coinbase Advanced",
            "Settings → API → Create API Key",
            "Select: Spot trading",
            "Copy Key + Secret → paste into bot",
          ]}
        />
        <KeyCard
          name="Bybit"
          url="https://www.bybit.com/en-US/api-management"
          steps={[
            "Account → API Management",
            "Create API Key → Spot",
            "Copy API Key + Secret → paste into bot",
          ]}
        />
        <KeyCard
          name="OKX"
          url="https://www.okx.com/account/my-api"
          steps={[
            "Account → API",
            "Create API Key → Spot",
            "Set Passphrase if required",
            "Copy Key + Secret + Passphrase → paste into bot",
          ]}
        />
      </div>

      <div className="card p-4">
        <h3 className="text-sm font-semibold text-ink mb-3">DEX / RPC Keys (bot operator)</h3>
        <p className="text-xs text-fog mb-3">
          The bot itself may need RPC endpoints to read DEX data and build transactions:
        </p>
        <ul className="text-xs text-fog space-y-1 list-disc list-inside mb-3">
          <li>Solana: Helius (helius.dev) — RPC + webhooks</li>
          <li>Ethereum/Base/BSC: Alchemy or Infura</li>
          <li>Swap quotes: Jupiter (Solana), 1inch or 0x (EVM)</li>
        </ul>
        <div className="pt-3 border-t border-gunmetal/50">
          <p className="text-xs text-fog/80">
            Security: Keys are AES-256-GCM encrypted per chat. Withdrawals should stay DISABLED. Rotate immediately if you suspect a leak.
          </p>
        </div>
      </div>
    </div>
  );
}

function KeyCard({ name, url, steps }: { name: string; url: string; steps: string[] }) {
  return (
    <div className="card p-4">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-hull flex items-center justify-center text-ink">
            🏦
          </div>
          <div className="text-sm font-semibold text-ink">{name}</div>
        </div>
        <a href={url} target="_blank" rel="noopener noreferrer" className="text-[10px] text-teal hover:text-tealDeep underline underline-offset-2">
          Open {name}
        </a>
      </div>
      <ol className="text-xs text-fog space-y-1 list-decimal list-inside">
        {steps.map((s, i) => (
          <li key={i}>{s}</li>
        ))}
      </ol>
    </div>
  );
}
