/**
 * DEX execution — unsigned transaction building for user wallet signing.
 *
 * Solana: Jupiter Aggregator API (quote + build unsigned tx).
 * EVM (Base/Ethereum/BSC): 1inch or 0x swap API (quote + build tx data).
 *
 * The server NEVER sees private keys. It returns an unsigned transaction
 * payload that the user signs in their wallet app (opened via deep link).
 */

import { getSettings } from "../storage/queries.js";

const JUPITER_QUOTE_API = "https://quote-api.jup.ag/v6/quote";
const JUPITER_SWAP_API = "https://quote-api.jup.ag/v6/swap";

const ONEINCH_API = "https://api.1inch.io/v5.0";

/** Supported DEX chains and their swap routes. */
export const DEX_ROUTES = {
  solana: { router: "jupiter", nativeMint: "So11111111111111111111111111111111111111112" },
  ethereum: { router: "1inch", chainId: 1 },
  base: { router: "1inch", chainId: 8453 },
  bsc: { router: "1inch", chainId: 56 },
  polygon: { router: "1inch", chainId: 137 },
  arbitrum: { router: "1inch", chainId: 42161 },
} as const;

export type DexChain = keyof typeof DEX_ROUTES;

/**
 * Get a swap quote from Jupiter (Solana).
 */
export async function jupiterQuote(opts: {
  inputMint: string;
  outputMint: string;
  amount: string; // raw units
  slippageBps?: number;
}) {
  const params = new URLSearchParams({
    inputMint: opts.inputMint,
    outputMint: opts.outputMint,
    amount: opts.amount,
    slippageBps: String(opts.slippageBps ?? 50),
    onlyDirectRoutes: "false",
  });
  const res = await fetch(`${JUPITER_QUOTE_API}?${params}`, {
    headers: { accept: "application/json" },
  });
  if (!res.ok) throw new Error(`Jupiter quote failed: ${res.status}`);
  return res.json();
}

/**
 * Build an unsigned Jupiter swap transaction.
 * Returns { transaction: serialized unsigned tx } for the wallet to sign.
 */
export async function jupiterSwap(opts: {
  quoteResponse: any;
  userPublicKey: string;
  destinationTokenAccount?: string;
}) {
  const res = await fetch(JUPITER_SWAP_API, {
    method: "POST",
    headers: { "Content-Type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      quoteResponse: opts.quoteResponse,
      userPublicKey: opts.userPublicKey,
      destinationTokenAccount: opts.destinationTokenAccount || null,
    }),
  });
  if (!res.ok) throw new Error(`Jupiter swap failed: ${res.status}`);
  const data = (await res.json()) as any;
  return {
    transaction: data.transaction, // base64-encoded unsigned tx
    lastValidBlockHeight: data.lastValidBlockHeight,
  };
}

/**
 * Get a swap quote from 1inch (EVM chains).
 */
export async function oneInchQuote(opts: {
  chainId: number;
  src: string;
  dst: string;
  amount: string; // raw units
  from: string;
  slippage?: number;
}) {
  const params = new URLSearchParams({
    src: opts.src,
    dst: opts.dst,
    amount: opts.amount,
    from: opts.from,
    slippage: String(opts.slippage ?? 100),
  });
  const res = await fetch(`${ONEINCH_API}/${opts.chainId}/quote?${params}`, {
    headers: { accept: "application/json" },
  });
  if (!res.ok) throw new Error(`1inch quote failed: ${res.status}`);
  return res.json();
}

/**
 * Build 1inch swap transaction data (to, data, value, gas) for user signing.
 */
export async function oneInchBuildTx(opts: {
  chainId: number;
  src: string;
  dst: string;
  amount: string;
  from: string;
  slippage?: number;
  disableGasEstimate?: boolean;
}) {
  const params = new URLSearchParams({
    src: opts.src,
    dst: opts.dst,
    amount: opts.amount,
    from: opts.from,
    slippage: String(opts.slippage ?? 100),
    disableGasEstimate: String(opts.disableGasEstimate ?? true),
  });
  const res = await fetch(`${ONEINCH_API}/${opts.chainId}/swap?${params}`, {
    headers: { accept: "application/json" },
  });
  if (!res.ok) throw new Error(`1inch swap tx failed: ${res.status}`);
  return res.json();
}

/**
 * Resolve a DEX route for a chain. Returns route config + a function to get
 * a quote and build an unsigned tx.
 */
export function resolveDexRoute(chain: DexChain) {
  const route = DEX_ROUTES[chain];
  if (!route) throw new Error(`No DEX route for chain ${chain}`);
  return route;
}
