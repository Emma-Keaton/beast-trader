/** Is this token one you can sell again? GoPlus is free and needs no key. */
import { CHAINS } from "./chains.js";
import { call } from "./net.js";

const EVM_BLOCKS = {
  is_honeypot: "it can be bought but not sold",
  cannot_sell_all: "holders cannot sell everything",
  cannot_buy: "it cannot be bought",
  owner_change_balance: "its owner can change balances",
  hidden_owner: "it has a hidden owner",
  can_take_back_ownership: "its owner can take back control",
  selfdestruct: "its contract can be destroyed",
};
const SOLANA_BLOCKS = {
  freezable: "its creator can freeze your tokens",
  balance_mutable_authority: "its creator can change balances",
  closable: "its creator can close it",
  mintable: "its creator can print more",
};
const MAX_TAX = 0.05;

/** Pure: the reasons not to buy, from one GoPlus record. */
export function tokenRisks(kind, t) {
  if (!t) return ["it could not be safety-checked"];
  if (kind === "solana") {
    if (Number(t.trusted_token) === 1) return [];
    const out = Object.entries(SOLANA_BLOCKS).filter(([k]) => t[k]?.status === "1").map(([, why]) => why);
    if (t.non_transferable === "1") out.push("it cannot be transferred");
    if (t.transfer_hook?.length) out.push("it runs extra code on every transfer");
    if (Object.keys(t.transfer_fee ?? {}).length) out.push("it takes a fee on every transfer");
    return out;
  }
  const out = Object.entries(EVM_BLOCKS).filter(([k]) => t[k] === "1").map(([, why]) => why);
  if (t.is_open_source !== "1") out.push("its code is not public");
  // Fees are often missing for well-known coins, which are vetted another way.
  const wellKnown = t.trust_list === "1" || t.is_in_cex?.listed === "1";
  for (const [k, name] of [["buy_tax", "buying"], ["sell_tax", "selling"]]) {
    // An empty value means GoPlus could not simulate the trade.
    if (t[k] === undefined || t[k] === "") {
      if (!wellKnown) out.push(`the cost of ${name} it is unknown`);
    } else if (!(Number(t[k]) <= MAX_TAX)) out.push(`it takes ${(Number(t[k]) * 100).toFixed(0)}% when ${name}`);
  }
  return out;
}

export async function checkToken(chain, token) {
  const c = CHAINS[chain];
  const path = c.kind === "solana" ? "solana/token_security" : `token_security/${c.id}`;
  const j = await call(`https://api.gopluslabs.io/api/v1/${path}?contract_addresses=${token}`, { timeoutMs: 8000 }).catch(() => null);
  return tokenRisks(c.kind, j?.result?.[c.kind === "solana" ? token : token.toLowerCase()]);
}
