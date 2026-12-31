/**
 * The permission a user grants: swap, and nothing else.
 *
 * Privy enforces these rules inside its secure enclave, so they hold even if this
 * server is broken into. Anything not listed is denied, which covers plain
 * transfers, message signing and key export.
 *
 * What they cannot express is stated so nobody relies on it: they do not cap a
 * trade's size on Solana, or prove who receives a swap's output. `trade.js`
 * enforces those on this server.
 */
import { CHAINS } from "./chains.js";

/** KyberSwap's router, at one address on every chain used here. */
export const EVM_ROUTER = "0x6131B5fae19EA4f9D964eAc0408E4408b66337b5";

export const JUPITER = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
const COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111";
const TOKEN_ACCOUNTS = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
export const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
/** Programs a swap may call directly. The token program is limited further, to closing an empty account. */
export const SOLANA_PROGRAMS = [COMPUTE_BUDGET, TOKEN_ACCOUNTS, JUPITER];

const APPROVE_ABI = [{
  name: "approve", type: "function", stateMutability: "nonpayable",
  inputs: [{ name: "spender", type: "address" }, { name: "amount", type: "uint256" }],
  outputs: [{ name: "", type: "bool" }],
}];

const chainIds = Object.values(CHAINS).filter((c) => c.kind === "evm").map((c) => String(c.id));
const cond = (field_source, field, operator, value, extra = {}) => ({ field_source, field, ...extra, operator, value });
const onOurChains = cond("ethereum_transaction", "chain_id", "in", chainIds);
const noCoins = cond("ethereum_transaction", "value", "lte", "0x0");

export const POLICIES = {
  ethereum: {
    version: "1.0", name: "Beast Trader: swap only (EVM)", chain_type: "ethereum",
    rules: [
      { name: "Swap through the KyberSwap router", method: "eth_sendTransaction", action: "ALLOW", conditions: [cond("ethereum_transaction", "to", "eq", EVM_ROUTER), onOurChains, noCoins] },
      { name: "Let only that router spend a token", method: "eth_sendTransaction", action: "ALLOW", conditions: [cond("ethereum_calldata", "approve.spender", "eq", EVM_ROUTER, { abi: APPROVE_ABI }), onOurChains, noCoins] },
    ],
  },
  solana: {
    version: "1.0", name: "Beast Trader: swap only (Solana)", chain_type: "solana",
    rules: [
      { name: "Swap through Jupiter", method: "signTransaction", action: "ALLOW", conditions: [cond("solana_program_instruction", "programId", "in", SOLANA_PROGRAMS)] },
      { name: "Close an empty token account", method: "signTransaction", action: "ALLOW", conditions: [cond("solana_token_program_instruction", "instructionName", "eq", "CloseAccount")] },
    ],
  },
};
