import { useState } from "react";
import { useSendTransaction } from "@privy-io/react-auth";
import { useSignAndSendTransaction, useWallets } from "@privy-io/react-auth/solana";
import {
  address, appendTransactionMessageInstructions, compileTransaction, createNoopSigner, createTransactionMessage,
  getBase58Decoder, getTransactionEncoder, isAddress as isSolana, pipe, setTransactionMessageFeePayer, setTransactionMessageLifetimeUsingBlockhash,
  type Blockhash, type Instruction,
} from "@solana/kit";
import { getAddMemoInstruction } from "@solana-program/memo";
import { getTransferSolInstruction } from "@solana-program/system";
import { TOKEN_PROGRAM_ADDRESS, findAssociatedTokenPda, getCreateAssociatedTokenIdempotentInstructionAsync, getTransferCheckedInstruction } from "@solana-program/token";
import { encodeFunctionData, erc20Abi, isAddress as isEvm, parseUnits, zeroAddress, type Address } from "viem";
import { api, type ChainBalance, type WalletChain } from "../lib/api";
import { ConfirmModal } from "../components/ui";
import { Help } from "../components/Guide";
import { shortAddr } from "../lib/format";

type Coin = "usdc" | "usdt" | "native";
type Request = { chain: WalletChain; coin: Coin; to: string; raw: bigint; memo: string };

/** Only the wallet's owner can approve this. The server's permission does not cover it. */
export function useWithdraw(solanaAddress: string, evmAddress: string) {
  const { sendTransaction } = useSendTransaction();
  const { signAndSendTransaction } = useSignAndSendTransaction();
  const { wallets } = useWallets();

  async function sendSolana({ chain, coin, to, raw, memo }: Request) {
    const wallet = wallets.find((w) => w.address === solanaAddress);
    if (!wallet) throw new Error("Your Solana wallet is still loading. Try again in a moment.");
    const destination = address(to);
    // Asked through our server: public Solana services often refuse browsers.
    const ready = await api.solanaTransfer(to);

    const owner = createNoopSigner(address(solanaAddress));
    const list: Instruction[] = [];
    if (memo) list.push(getAddMemoInstruction({ memo }));
    if (coin === "native") list.push(getTransferSolInstruction({ source: owner, destination, amount: raw }));
    else {
      const mint = address(chain[coin]);
      const pda = async (o: typeof destination) => (await findAssociatedTokenPda({ owner: o, mint, tokenProgram: TOKEN_PROGRAM_ADDRESS }))[0];
      const [source, target] = await Promise.all([pda(owner.address), pda(destination)]);
      list.push(await getCreateAssociatedTokenIdempotentInstructionAsync({ payer: owner, owner: destination, mint }));
      list.push(getTransferCheckedInstruction({ source, mint, destination: target, authority: owner, amount: raw, decimals: coin === "usdt" ? chain.usdtDecimals : chain.usdcDecimals }));
    }
    const lifetime = { blockhash: ready.blockhash as Blockhash, lastValidBlockHeight: BigInt(ready.lastValidBlockHeight) };
    const message = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayer(owner.address, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(lifetime, m),
      (m) => appendTransactionMessageInstructions(list, m),
    );
    const { signature } = await signAndSendTransaction({
      transaction: getTransactionEncoder().encode(compileTransaction(message)) as Uint8Array,
      wallet,
      chain: "solana:mainnet",
    });
    return getBase58Decoder().decode(signature);
  }

  async function sendEvm({ chain, coin, to, raw }: Request) {
    const tx =
      coin === "native"
        ? { to: to as Address, value: raw }
        : { to: chain[coin] as Address, value: 0n, data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to as Address, raw] }) };
    return (await sendTransaction({ ...tx, chainId: chain.id! }, { address: evmAddress })).hash;
  }

  return (r: Request) => (r.chain.kind === "solana" ? sendSolana(r) : sendEvm(r));
}

const floor6 = (n: number) => String(Math.max(0, Math.floor(n * 1e6) / 1e6));

export function WithdrawForm({ chains, balances, solana, evm, onDone }: { chains: WalletChain[]; balances: ChainBalance[]; solana: string; evm: string; onDone: () => void }) {
  const withdraw = useWithdraw(solana, evm);
  const [key, setKey] = useState(() => balances.find((b) => (b.usdc ?? 0) > 0)?.chain ?? chains[0].key);
  const [coin, setCoin] = useState<Coin>("usdc");
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [memo, setMemo] = useState("");
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState("");

  const chain = chains.find((c) => c.key === key) ?? chains[0];
  const held = balances.find((b) => b.chain === key);
  const have = held?.[coin];
  // Sending the last of the fee coin would leave nothing to pay the fee with.
  const max = have == null ? null : coin !== "native" ? have : Math.max(0, have - chain.minNative);
  const name = coin === "native" ? chain.native : coin.toUpperCase();
  const own = chain.kind === "solana" ? solana : evm;

  function problem() {
    const valid = chain.kind === "solana" ? isSolana(to) : isEvm(to) && to !== zeroAddress;
    if (!valid) return `That is not a valid ${chain.label} address.`;
    if (to.toLowerCase() === own.toLowerCase()) return "That is this wallet's own address.";
    if ([chain.usdc, chain.usdt].some((x) => x.toLowerCase() === to.toLowerCase())) return "That is a coin's contract, not a wallet. Money sent there is lost.";
    if (!/^\d+(\.\d+)?$/.test(amount) || !(Number(amount) > 0)) return "Enter an amount.";
    if (max == null) return `The ${chain.label} balance could not be read. Try again in a moment.`;
    if (Number(amount) > max) return coin === "native" ? `You can send up to ${floor6(max)} ${name}, which leaves enough for the fee.` : `You have ${floor6(max)} ${name} on ${chain.label}.`;
    return "";
  }

  async function send() {
    setBusy(true);
    try {
      const decimals = coin === "usdc" ? chain.usdcDecimals : coin === "usdt" ? chain.usdtDecimals : chain.kind === "solana" ? 9 : 18;
      const hash = await withdraw({ chain, coin, to, raw: parseUnits(amount, decimals), memo: memo.trim() });
      setSent(chain.tx + hash);
      setAmount("");
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      setReview(false);
    }
  }

  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); const p = problem(); setError(p); setSent(""); if (!p) setReview(true); }}>
      <Help topic="withdraw" label="How do I withdraw?" />
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="w-chain" className="field-label">Network</label>
          <select id="w-chain" className="input" value={key} onChange={(e) => { setKey(e.target.value); setTo(""); setAmount(""); }}>
            {chains.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="w-coin" className="field-label">Coin</label>
          <select id="w-coin" className="input" value={coin} onChange={(e) => { setCoin(e.target.value as Coin); setAmount(""); }}>
            <option value="usdc">USDC</option>
            <option value="usdt">USDT</option>
            <option value="native">{chain.native}</option>
          </select>
        </div>
      </div>
      <div>
        <label htmlFor="w-to" className="field-label">Send to this {chain.label} address</label>
        <input id="w-to" className="input font-mono" autoComplete="off" spellCheck={false} placeholder="Paste from your wallet or exchange" value={to} onChange={(e) => setTo(e.target.value.trim())} />
      </div>
      <div>
        <label htmlFor="w-amount" className="field-label">Amount in {name}</label>
        <div className="flex gap-2">
          <input id="w-amount" className="input tnum" inputMode="decimal" autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value.replace(",", ".").trim())} />
          <button type="button" className="btn-secondary !px-4" disabled={!max} onClick={() => setAmount(floor6(max ?? 0))}>All</button>
        </div>
        <p className="muted-caption mt-1.5 text-xs">{have == null ? "Balance unavailable right now." : `You have ${floor6(have)} ${name} on ${chain.label}.`}</p>
      </div>
      {chain.kind === "solana" && (
        <details>
          <summary className="cursor-pointer py-1 text-sm font-medium text-brand-600 dark:text-brand-300">My exchange asks for a memo</summary>
          <input aria-label="Memo" className="input mt-2" maxLength={100} value={memo} onChange={(e) => setMemo(e.target.value)} />
        </details>
      )}
      {error && <p role="alert" className="text-sm text-bear">{error}</p>}
      {sent && <p role="status" className="text-sm">Sent. <a className="font-semibold text-brand-600 underline dark:text-brand-300" href={sent} target="_blank" rel="noreferrer">See it on the network</a></p>}
      <button type="submit" className="btn-primary">Review withdrawal</button>

      <ConfirmModal
        open={review}
        title={`Send ${amount} ${name}?`}
        body={
          <>
            <p>On <strong>{chain.label}</strong>, to:</p>
            <p className="break-all rounded-control border border-white/10 p-3 font-mono text-xs">{to}</p>
            <p>Check that {shortAddr(to)} accepts {name} on {chain.label}. A transfer cannot be undone.</p>
            <p><strong>First time to this address?</strong> Send a small amount, wait until it arrives, then send the rest.</p>
          </>
        }
        confirmLabel="Send it"
        cancelLabel="Go back"
        busy={busy}
        onCancel={() => setReview(false)}
        onConfirm={() => void send()}
      />
    </form>
  );
}
