/** The Beast wallet: set-up, balances, limits and positions. */
import { Router } from "express";
import { config } from "../config.js";
import { editSettings, findRows, getSettings } from "../store.js";
import { rateLimit } from "../core/ratelimit.js";
import { capabilities } from "../services/capabilities.js";
import { liveExitsEnabled, liveTradingEnabled } from "../services/executor.js";
import { syncSafety } from "../services/safety.js";
import { CAP, confirmLink, linkedBalances, prepareLink, startLink, unlink } from "../services/onchain/linked.js";
import { DAILY_LIMIT, balances, connectWallet, noteBackup, publicWallet, walletConfig, walletEnabled, walletRules } from "../services/onchain/wallet.js";
import { isEvmAddress, isSolanaAddress } from "../services/onchain/chains.js";
import { paidChains } from "../services/onchain/feewallet.js";
import { careState } from "../services/walletcare.js";
import { isTester } from "../services/access.js";
import { GUARD } from "../services/guard.js";
import { rpc } from "../services/onchain/net.js";
import { closePosition, openPositions } from "../services/onchain/trade.js";

const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const perUser = (max) => rateLimit({ windowMs: 60_000, max, key: (req) => req.deviceId });

const TOKEN_PROGRAMS = ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"];

export const walletRouter = Router();

/** For the page that opens inside Phantom or MetaMask, where the only proof is the pass it was given. */
export const linkRouter = Router();
const answer = (res, { status = 200, ...body }) => res.status(status).json(body);
const unread = () => ({ status: 503, error: "The network could not be read just now. Nothing was changed. Try again in a moment." });
linkRouter.post("/prepare", ah(async (req, res) => answer(res, await prepareLink(req.body?.token, req.body?.owner).catch(unread))));
linkRouter.post("/confirm", ah(async (req, res) => answer(res, await confirmLink(req.body?.token, req.body?.owner).catch(unread))));

walletRouter.get("/wallet", ah(async (req, res) => {
  const settings = (await getSettings(req.deviceId)) ?? {};
  const { connected, ...wallet } = publicWallet(settings);
  res.json({
    ...walletConfig(),
    ...wallet,
    connected,
    server_live: liveTradingEnabled() && config.network === "mainnet",
    mode: capabilities(settings).trading_mode,
    authority: capabilities(settings).trade_authority,
    positions: await openPositions(req.deviceId),
    linked: await linkedBalances(connected ? settings : null),
    linkCap: CAP,
    invited: await isTester(req.deviceId),
    start_usd: GUARD.startUsd,
    start_usd_ethereum: GUARD.ethereumUsd,
    fees_paid_on: walletEnabled() ? await paidChains() : [],
    care: connected ? await careState(req.deviceId) : { waiting: [], ready: [] },
  });
}));

/** A wallet can be funded before it is connected, so the page may name the addresses to look up. */
walletRouter.post("/wallet/balances", perUser(12), ah(async (req, res) => {
  const { solana, evm } = req.body ?? {};
  const saved = publicWallet(await getSettings(req.deviceId));
  res.json(await balances({ solana: isSolanaAddress(solana) ? solana : saved.solana, evm: isEvmAddress(evm) ? evm : saved.evm }));
}));

/** What a browser needs to build its own Solana withdrawal. The user signs it; this server cannot. */
walletRouter.post("/wallet/solana-transfer", perUser(12), ah(async (req, res) => {
  const to = req.body?.to;
  if (!isSolanaAddress(to)) return res.status(400).json({ error: "That is not a valid Solana address." });
  const [account, latest] = await Promise.all([
    rpc("solana", "getAccountInfo", [to, { encoding: "base64", commitment: "confirmed" }]),
    rpc("solana", "getLatestBlockhash", [{ commitment: "confirmed" }]),
  ]).catch(() => []);
  if (!latest?.value) return res.status(503).json({ error: "Solana could not be reached. Nothing was sent. Try again in a moment." });
  // Money sent to a token account's own address, or to a program, cannot be recovered.
  if (account?.value && (account.value.executable || TOKEN_PROGRAMS.includes(account.value.owner))) {
    return res.status(400).json({ error: "That is not a wallet address. Copy the main receiving address instead." });
  }
  res.json(latest.value);
}));

const withSignIn = (fn) => ah(async (req, res) => {
  if (!walletEnabled()) return res.status(503).json({ error: "Beast wallets are not switched on for this app yet." });
  const token = req.body?.accessToken;
  if (typeof token !== "string" || token.length > 4000) return res.status(400).json({ error: "Please sign in to your wallet first." });
  answer(res, await fn(req.deviceId, token));
});
walletRouter.post("/wallet/rules", perUser(10), withSignIn(walletRules));
walletRouter.post("/wallet/connect", perUser(10), withSignIn(connectWallet));
/** After the person added or removed a backup email. The wallet service is asked; the browser's word is not enough. */
walletRouter.post("/wallet/backup", perUser(10), withSignIn(noteBackup));

/** They say they saved their keys, which ends the reminders. The keys themselves never come here. */
walletRouter.post("/wallet/keys-saved", ah(async (req, res) => {
  const settings = await editSettings(req.deviceId, (s) => (s.trading_wallet ? { ...s, trading_wallet: { ...s.trading_wallet, keys_saved: true } } : null));
  res.json({ wallet: publicWallet(settings) });
}));

const ROUTES = ["exchange", "wallet", "none"];
/** Where they are in adding money, so they can go on later and be reminded once or twice. */
walletRouter.put("/wallet/funding", ah(async (req, res) => {
  const { from, step, exchange = null, chain = null } = req.body ?? {};
  if (from === null) {
    await editSettings(req.deviceId, ({ funding: _gone, ...s }) => s);
    return res.json({ funding: null });
  }
  const short = (v) => v === null || (typeof v === "string" && /^[a-z]{1,20}$/.test(v));
  if (!ROUTES.includes(from) || !Number.isInteger(step) || step < 0 || step > 20 || !short(exchange) || !short(chain)) return res.status(400).json({ error: "that is not a step" });
  const s = await editSettings(req.deviceId, (now) => ({ ...now, funding: { from, step, exchange, chain, at: new Date().toISOString(), reminded: now.funding?.reminded ?? 0 } }));
  res.json({ funding: s.funding });
}));

/** Link the person's own wallet: they sign once there, and trades may then draw USDC from it up to their cap. */
walletRouter.post("/wallet/link", perUser(10), ah(async (req, res) => answer(res, await startLink(req.deviceId, req.body ?? {}))));
walletRouter.delete("/wallet/link/:chain", ah(async (req, res) => {
  await unlink(req.deviceId, req.params.chain);
  res.json({ ok: true });
}));

/** Always allowed. The app also removes the permission at Privy. */
walletRouter.post("/wallet/disconnect", ah(async (req, res) => {
  const rest = await editSettings(req.deviceId, ({ trading_wallet: _gone, ...s }) => s);
  res.json({ wallet: publicWallet(rest), open_positions: (await openPositions(req.deviceId)).length });
}));

walletRouter.put("/wallet/limit", ah(async (req, res) => {
  const usd = Number(req.body?.daily_limit_usd);
  if (!(usd >= DAILY_LIMIT.min && usd <= DAILY_LIMIT.max)) return res.status(400).json({ error: `Choose a daily limit from $${DAILY_LIMIT.min} to $${DAILY_LIMIT.max}.` });
  const settings = await editSettings(req.deviceId, (s) => ({ ...s, onchain_daily_usd: usd }));
  res.json({ wallet: publicWallet(settings) });
}));

/** Sell one position now, at the user's request. */
walletRouter.post("/wallet/positions/:id/sell", perUser(6), ah(async (req, res) => {
  if (!liveExitsEnabled()) return res.status(409).json({ error: "Real money is switched off for the whole app. You can still move your coins out from this page." });
  const safety = await syncSafety();
  if (!safety.ok || safety.exitsHalted) return res.status(409).json({ error: "Trading is paused for everyone right now. You can still move your coins out from this page." });
  const [order] = await findRows("orders", { id: req.params.id, device_id: req.deviceId, mode: "live", venue: "dex" }, { limit: 1 });
  if (!order) return res.status(404).json({ error: "That position was not found." });
  const done = await closePosition(order, "you chose to sell");
  if (!done) return res.status(409).json({ error: "This position is already being sold or is closed." });
  res.json(done);
}));
