/**
 * The on-chain markets a Beast wallet can use: every chain the scanner covers
 * that an exchange account cannot. Every trade is paid for in USDC, so there is
 * one coin to explain and one to count. `native` pays the network fee.
 *
 * USDT is accepted too: it is swapped to USDC when it arrives. `firstFee` is the
 * one amount the app's own fee wallet sends a new person, just enough to begin.
 */
const evm = (id, label, native, usdc, usdt, o = {}) => ({
  kind: "evm", id, caip2: `eip155:${id}`, label, native, nativeDecimals: 18, nativeToken: "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE", usdc, usdcDecimals: 6, usdt, usdtDecimals: 6, firstFee: o.minNative * 1.2, ...o,
});

export const CHAINS = {
  solana: {
    kind: "solana", label: "Solana", native: "SOL", nativeDecimals: 9, nativeToken: "So11111111111111111111111111111111111111112", minNative: 0.01, firstFee: 0.012,
    usdc: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", usdcDecimals: 6, usdt: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", usdtDecimals: 6,
    rpc: ["https://solana-rpc.publicnode.com", "https://api.mainnet-beta.solana.com"], tx: "https://solscan.io/tx/",
  },
  base: evm(8453, "Base", "ETH", "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", "0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2", { minNative: 0.0003, rpc: ["https://base-rpc.publicnode.com", "https://mainnet.base.org"], tx: "https://basescan.org/tx/" }),
  arbitrum: evm(42161, "Arbitrum", "ETH", "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9", { minNative: 0.0003, rpc: ["https://arbitrum-one-rpc.publicnode.com", "https://arb1.arbitrum.io/rpc"], tx: "https://arbiscan.io/tx/" }),
  // Both dollars on BNB Chain have 18 decimals, unlike everywhere else.
  bsc: evm(56, "BNB Chain", "BNB", "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d", "0x55d398326f99059fF775485246999027B3197955", { usdcDecimals: 18, usdtDecimals: 18, minNative: 0.001, rpc: ["https://bsc-rpc.publicnode.com", "https://bsc-dataseed.bnbchain.org"], tx: "https://bscscan.com/tx/" }),
  polygon: evm(137, "Polygon", "POL", "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359", "0xc2132D05D31c914a87C6611C10748AEb04B58e8F", { minNative: 0.5, rpc: ["https://polygon-bor-rpc.publicnode.com", "https://polygon.drpc.org"], tx: "https://polygonscan.com/tx/" }),
  avalanche: evm(43114, "Avalanche", "AVAX", "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E", "0x9702230A8Ea53601f5cD2dc00fDBc13d4dF4A8c7", { minNative: 0.02, rpc: ["https://avalanche-c-chain-rpc.publicnode.com", "https://api.avax.network/ext/bc/C/rpc"], tx: "https://snowtrace.io/tx/" }),
  ethereum: evm(1, "Ethereum", "ETH", "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", "0xdAC17F958D2ee523a2206206994597C13D831ec7", { minNative: 0.003, rpc: ["https://ethereum-rpc.publicnode.com", "https://eth.drpc.org"], tx: "https://etherscan.io/tx/" }),
};

export const chainOf = (name) => (Object.hasOwn(CHAINS, String(name)) ? CHAINS[name] : null);

export const isEvmAddress = (a) => /^0x[0-9a-fA-F]{40}$/.test(a ?? "");
export const isSolanaAddress = (a) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a ?? "");
export const isTokenAddress = (chain, a) => (chainOf(chain)?.kind === "solana" ? isSolanaAddress(a) : Boolean(chainOf(chain)) && isEvmAddress(a));

/** Solana addresses are case sensitive; Ethereum-type ones are not. */
export const sameAddress = (chain, a, b) =>
  Boolean(a && b) && (chainOf(chain)?.kind === "evm" ? a.toLowerCase() === b.toLowerCase() : a === b);

/** Decimal number to integer base units, rounded down, without float drift. */
export function toRaw(amount, decimals) {
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) return 0n;
  const [whole, frac = ""] = n.toFixed(Math.min(decimals, 12)).split(".");
  return BigInt(whole + frac.slice(0, decimals).padEnd(decimals, "0"));
}
export const fromRaw = (raw, decimals) => Number(raw) / 10 ** decimals;
