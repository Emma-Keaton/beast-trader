/**
 * Talks to the wallet this page was opened in: Phantom, Solflare, MetaMask and
 * others announce themselves the same way, in their own browser and as an
 * extension on a computer.
 */
import {
  address, appendTransactionMessageInstructions, compileTransaction, createNoopSigner, createTransactionMessage, getTransactionEncoder, pipe,
  setTransactionMessageFeePayer, setTransactionMessageLifetimeUsingBlockhash, type Blockhash, type Instruction,
} from "@solana/kit";
import { getTransferSolInstruction } from "@solana-program/system";
import { TOKEN_PROGRAM_ADDRESS, findAssociatedTokenPda, getApproveCheckedInstruction, getCreateAssociatedTokenIdempotentInstructionAsync, getRevokeInstruction } from "@solana-program/token";
import { getWallets } from "@wallet-standard/app";
import { encodeFunctionData, erc20Abi, numberToHex, type Address } from "viem";

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) || "";

export interface LinkRequest {
  chain: { key: string; label: string; kind: "solana" | "evm"; id: number | null; native: string; nativeDecimals: number; usdc: string; usdcDecimals: number; rpc: string; tx: string };
  /** The trading wallet that gets the allowance. */
  spender: string;
  cap_usd: number;
}
export interface LinkReady extends LinkRequest {
  usdc: number;
  native: number;
  has_account: boolean;
  cap_raw: string;
  /** Fee coin to send along, so the trading wallet can pay the network. */
  fees_raw: string;
  fees: number;
  open_account: boolean;
  extra_sol: number;
  latest: { blockhash: string; lastValidBlockHeight: number } | null;
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${API_URL}/api/link/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error || "That did not work. Please try again.");
  return out as T;
}
export const about = (token: string) => post<LinkRequest>("prepare", { token });
export const prepare = (token: string, owner: string) => post<LinkReady>("prepare", { token, owner });
export const confirm = (token: string, owner: string) => post<{ done: boolean }>("confirm", { token, owner });

export interface OwnWallet {
  name: string;
  connect: () => Promise<{ address: string; approve: (r: LinkReady) => Promise<void> }>;
}

// ── Solana ────────────────────────────────────────────────────────────────
type SolAccount = { address: string; chains: readonly string[] };
type SolFeatures = {
  "standard:connect": { connect: () => Promise<{ accounts: readonly SolAccount[] }> };
  "solana:signAndSendTransaction": { signAndSendTransaction: (i: { account: SolAccount; chain: string; transaction: Uint8Array }) => Promise<unknown> };
};

async function solanaTransaction(owner: string, r: LinkReady): Promise<Uint8Array> {
  const mint = address(r.chain.usdc);
  const me = createNoopSigner(address(owner));
  const spender = address(r.spender);
  const [source] = await findAssociatedTokenPda({ owner: me.address, mint, tokenProgram: TOKEN_PROGRAM_ADDRESS });
  const list: Instruction[] = [];
  if (r.cap_usd === 0) list.push(getRevokeInstruction({ source, owner: me }));
  else {
    if (r.open_account) list.push(await getCreateAssociatedTokenIdempotentInstructionAsync({ payer: me, owner: spender, mint }));
    list.push(getApproveCheckedInstruction({ source, mint, delegate: spender, owner: me, amount: BigInt(r.cap_raw), decimals: r.chain.usdcDecimals }));
    if (BigInt(r.fees_raw) > 0n) list.push(getTransferSolInstruction({ source: me, destination: spender, amount: BigInt(r.fees_raw) }));
  }
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(me.address, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash({ blockhash: r.latest!.blockhash as Blockhash, lastValidBlockHeight: BigInt(r.latest!.lastValidBlockHeight) }, m),
    (m) => appendTransactionMessageInstructions(list, m),
  );
  return getTransactionEncoder().encode(compileTransaction(message)) as Uint8Array;
}

const MAINNET = "solana:mainnet";
const solanaWallets = (): OwnWallet[] =>
  getWallets().get().filter((w) => w.chains.includes(MAINNET) && "standard:connect" in w.features && "solana:signAndSendTransaction" in w.features).map((w) => ({
    name: w.name,
    connect: async () => {
      const f = w.features as unknown as SolFeatures;
      const { accounts } = await f["standard:connect"].connect();
      const account = accounts.find((a) => a.chains.includes(MAINNET));
      if (!account) throw new Error(`${w.name} has no Solana account.`);
      return {
        address: account.address,
        approve: async (r) => {
          await f["solana:signAndSendTransaction"].signAndSendTransaction({ account, chain: MAINNET, transaction: await solanaTransaction(account.address, r) });
        },
      };
    },
  }));

// ── Ethereum-type networks ────────────────────────────────────────────────
type Provider = { request: (r: { method: string; params?: unknown[] }) => Promise<unknown> };
const found = new Map<string, { name: string; provider: Provider }>();

async function switchTo(p: Provider, c: LinkRequest["chain"]) {
  const chainId = numberToHex(c.id!);
  try {
    await p.request({ method: "wallet_switchEthereumChain", params: [{ chainId }] });
  } catch (e) {
    // 4001: the person said no. Anything else usually means the wallet does not know this network yet.
    if ((e as { code?: number }).code === 4001) throw e;
    await p.request({ method: "wallet_addEthereumChain", params: [{ chainId, chainName: c.label, nativeCurrency: { name: c.native, symbol: c.native, decimals: 18 }, rpcUrls: [c.rpc], blockExplorerUrls: [new URL(c.tx).origin] }] });
  }
  const now = await p.request({ method: "eth_chainId" });
  if (Number(now) !== c.id) throw new Error(`Switch your wallet to ${c.label} and try again.`);
}

const evmWallet = (name: string, p: Provider): OwnWallet => ({
  name,
  connect: async () => {
    const [from] = (await p.request({ method: "eth_requestAccounts" })) as string[];
    if (!from) throw new Error("Your wallet shared no address.");
    return {
      address: from,
      approve: async (r) => {
        await switchTo(p, r.chain);
        const data = encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [r.spender as Address, BigInt(r.cap_raw)] });
        await p.request({ method: "eth_sendTransaction", params: [{ from, to: r.chain.usdc, value: "0x0", data }] });
        if (BigInt(r.fees_raw) > 0n) await p.request({ method: "eth_sendTransaction", params: [{ from, to: r.spender, value: numberToHex(BigInt(r.fees_raw)) }] });
      },
    };
  },
});

/** Calls back with the wallets on this page, now and whenever another one appears. */
export function watchWallets(kind: "solana" | "evm", tell: (w: OwnWallet[]) => void): () => void {
  if (kind === "solana") {
    const update = () => tell(solanaWallets());
    const off = getWallets().on("register", update);
    update();
    return off;
  }
  const update = () => {
    const list = [...found.values()].map((x) => evmWallet(x.name, x.provider));
    const plain = (window as unknown as { ethereum?: Provider }).ethereum;
    tell(list.length || !plain ? list : [evmWallet("Your wallet", plain)]);
  };
  const hear = (e: Event) => {
    const { info, provider } = (e as CustomEvent<{ info: { uuid: string; name: string }; provider: Provider }>).detail;
    found.set(info.uuid, { name: info.name, provider });
    update();
  };
  window.addEventListener("eip6963:announceProvider", hear);
  window.dispatchEvent(new Event("eip6963:requestProvider"));
  // Some wallets in phones only add themselves a moment after the page.
  const late = setTimeout(update, 1200);
  update();
  return () => {
    window.removeEventListener("eip6963:announceProvider", hear);
    clearTimeout(late);
  };
}

/** Opens this app's link page inside a wallet's own browser. */
export const WALLET_APPS: { id: string; name: string; works: (chain: string) => boolean; open: (url: string) => string }[] = [
  { id: "phantom", name: "Phantom", works: (c) => ["solana", "base", "ethereum", "polygon"].includes(c), open: (u) => `https://phantom.app/ul/browse/${encodeURIComponent(u)}?ref=${encodeURIComponent(new URL(u).origin)}` },
  { id: "solflare", name: "Solflare", works: (c) => c === "solana", open: (u) => `https://solflare.com/ul/v1/browse/${encodeURIComponent(u)}?ref=${encodeURIComponent(new URL(u).origin)}` },
  { id: "metamask", name: "MetaMask", works: (c) => c !== "solana", open: (u) => `https://link.metamask.io/dapp/${u.replace(/^https?:\/\//, "")}` },
  { id: "trust", name: "Trust Wallet", works: (c) => c !== "solana", open: (u) => `https://link.trustwallet.com/open_url?coin_id=60&url=${encodeURIComponent(u)}` },
];
