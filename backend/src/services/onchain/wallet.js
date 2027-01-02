/** The Beast wallet as the rest of the app sees it. */
import { config } from "../../config.js";
import { editSettings, getSettings } from "../../store.js";
import { isTester } from "../access.js";
import { CHAINS, chainOf, fromRaw } from "./chains.js";
import { nativeBalance, tokenBalance } from "./net.js";
import { RULES_VERSION, policiesFor } from "./policy.js";
import { createPolicy, hasPermission, userWallets, verifyAccessToken } from "./privy.js";

export const DAILY_LIMIT = { min: 5, max: 5000, default: 100 };

export const walletEnabled = () => {
  const p = config.privy;
  return Boolean(p.appId && p.appSecret && p.authorizationKey && p.signerId && p.policyOwnerId);
};

/** The wallet that trades on a chain, or null when it is not connected. */
export function walletFor(settings, chain) {
  const c = chainOf(chain);
  const w = c && settings?.trading_wallet;
  return (w && walletEnabled() && (c.kind === "solana" ? w.solana : w.evm)) || null;
}

export const walletConnected = (settings) => Boolean(walletFor(settings, "solana") && walletFor(settings, "base"));
export const dailyLimit = (settings) => Number(settings?.onchain_daily_usd) || DAILY_LIMIT.default;

/** Everything the web app needs, none of it secret. */
export const walletConfig = () => ({
  enabled: walletEnabled(),
  appId: config.privy.appId,
  signerId: config.privy.signerId,
  dailyLimit: DAILY_LIMIT,
  chains: Object.entries(CHAINS).map(([key, c]) => ({
    key, label: c.label, kind: c.kind, id: c.id ?? null, native: c.native, minNative: c.minNative, usdc: c.usdc, usdcDecimals: c.usdcDecimals, usdt: c.usdt, usdtDecimals: c.usdtDecimals, tx: c.tx,
  })),
});

export const publicWallet = (settings) => ({
  connected: walletConnected(settings),
  solana: settings?.trading_wallet?.solana?.address ?? null,
  evm: settings?.trading_wallet?.evm?.address ?? null,
  /** A second way in exists, so losing Telegram does not mean losing the wallet. */
  backup: settings?.trading_wallet?.backup === true,
  keys_saved: settings?.trading_wallet?.keys_saved === true,
  funding: settings?.funding ?? null,
  daily_limit_usd: dailyLimit(settings),
});

/** Who a Privy sign-in belongs to, and the two wallets Privy says are theirs. */
async function ownerOf(deviceId, accessToken) {
  const userId = await verifyAccessToken(accessToken);
  if (!userId) return { error: "Your wallet sign-in could not be verified. Please sign in again.", status: 401 };
  const { solana, evm, telegramId, hasEmail } = await userWallets(userId);
  if (telegramId && deviceId.startsWith("tg:") && deviceId !== `tg:${telegramId}`) {
    return { error: "This wallet belongs to a different Telegram account.", status: 403 };
  }
  if (!solana || !evm) return { error: "Your Beast wallet is still being created. Try again in a moment.", status: 409 };
  return { solana, evm, backup: hasEmail };
}

/** The person added an email at the wallet service. Only the fact is kept here, never the address. */
export async function noteBackup(deviceId, accessToken) {
  const mine = await ownerOf(deviceId, accessToken);
  if (mine.error) return mine;
  const settings = await editSettings(deviceId, (s) => (s.trading_wallet?.evm?.address === mine.evm.address ? { ...s, trading_wallet: { ...s.trading_wallet, backup: mine.backup } } : null));
  return { wallet: publicWallet(settings) };
}

const fits = (p, { solana, evm }) => p?.version === RULES_VERSION && p.for?.solana === solana.address && p.for?.evm === evm.address;

const INVITED = { status: 403, error: "Real money is open to invited testers only for now. Practice works as normal." };

/** The rules this person is about to agree to. Made once for their two wallets, then reused. */
export async function walletRules(deviceId, accessToken) {
  if (!(await isTester(deviceId))) return INVITED;
  const mine = await ownerOf(deviceId, accessToken);
  if (mine.error) return mine;
  const saved = (await getSettings(deviceId))?.wallet_policies;
  if (fits(saved, mine)) return { policies: { solana: saved.solana, ethereum: saved.ethereum } };
  const rules = policiesFor({ solana: mine.solana.address, evm: mine.evm.address });
  const [solana, ethereum] = await Promise.all([createPolicy(rules.solana), createPolicy(rules.ethereum)]);
  await editSettings(deviceId, (s) => ({ ...s, wallet_policies: { version: RULES_VERSION, solana, ethereum, for: { solana: mine.solana.address, evm: mine.evm.address } } }));
  return { policies: { solana, ethereum } };
}

/**
 * Record a wallet the user connected in the app.
 *
 * Nothing the browser says is trusted: the token proves who the user is, Privy
 * says which wallets are theirs, and Privy confirms the permission they gave.
 */
export async function connectWallet(deviceId, accessToken) {
  if (!(await isTester(deviceId))) return INVITED;
  const { solana, evm, backup, ...problem } = await ownerOf(deviceId, accessToken);
  if (problem.error) return problem;
  const p = (await getSettings(deviceId))?.wallet_policies;
  const allowed = fits(p, { solana, evm }) ? await Promise.all([hasPermission(solana.id, p.solana), hasPermission(evm.id, p.ethereum)]) : [false];
  if (!allowed.every(Boolean)) return { error: "The trading permission is missing. Tap the button again and approve both steps.", status: 409 };
  const settings = await editSettings(deviceId, (s) => ({ ...s, trading_wallet: { solana, evm, backup, ...(s.trading_wallet?.keys_saved && s.trading_wallet.evm?.address === evm.address ? { keys_saved: true } : {}), connected_at: new Date().toISOString() },
    // An allowance belongs to one Beast wallet, so another one starts without links.
    linked_wallets: (s.linked_wallets ?? []).filter((l) => [solana.address, evm.address].includes(l.spender)),
  }));
  return { wallet: publicWallet(settings) };
}

/** The balance matters more than speed here, so a chain that cannot be read says so. */
export async function balances(addresses) {
  return Promise.all(
    Object.entries(CHAINS).map(async ([key, c]) => {
      const address = c.kind === "solana" ? addresses.solana : addresses.evm;
      if (!address) return { chain: key, usdc: null, usdt: null, native: null, ready: false };
      try {
        const [usdc, usdt, native] = await Promise.all([tokenBalance(key, c.usdc, address), tokenBalance(key, c.usdt, address), nativeBalance(key, address)]);
        const row = { chain: key, usdc: fromRaw(usdc, c.usdcDecimals), usdt: fromRaw(usdt, c.usdtDecimals), native: fromRaw(native, c.nativeDecimals) };
        return { ...row, ready: row.usdc >= 5 && row.native >= c.minNative };
      } catch {
        return { chain: key, usdc: null, usdt: null, native: null, ready: false };
      }
    }),
  );
}
