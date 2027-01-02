/**
 * Exchange connectivity via CCXT.
 *
 * CCXT (56MB, 104 exchanges) is the one heavyweight dependency in this app, and
 * it earns its place: hand-rolling HMAC signing, nonce management, rate-limit
 * handling, and per-exchange order formats for 100 venues is where real systems
 * quietly lose money. Its own docs describe a long history of signature bugs in
 * naive implementations.
 *
 * Loaded lazily, on first use. A 56MB import on boot would slow every cold start
 * and would be paid even by users who never trade, so `getExchange()` is the
 * only path that touches the module.
 *
 * ── The rule that governs this whole file ─────────────────────────────────
 * This module can **place** orders. It can never **withdraw**. There is no
 * withdrawal method here, no withdrawal path, and no code path that could be
 * coaxed into one. That is a deliberate design constraint, not an oversight:
 * withdrawal is a different operation from trading with entirely different
 * consequences, and no amount of UI polish changes the fact that a compromised
 * trading key can be drained if it can also withdraw. We recommend — and the
 * safety checklist requires — that users create API keys with withdrawals
 * disabled entirely.
 *
 * Credentials never appear in a log, an error message, or an API response. They
 * are read from the device's encrypted settings at call time and are not cached
 * beyond the lifetime of a single request.
 */

import { config } from "../config.js";
import crypto from "node:crypto";
import { decryptSecret, editSettings, encryptSecret, getSettings } from "../store.js";

/** Venues we expose. A shortlist beats CCXT's full list on purpose. */
export const SUPPORTED_EXCHANGES = [
  { id: "binance", label: "Binance", note: "Largest liquidity. Not available in some regions." },
  { id: "bybit", label: "Bybit", note: "Good liquidity, widely accessible." },
  { id: "coinbase", label: "Coinbase", note: "Strong for US and EU users." },
  { id: "kraken", label: "Kraken", note: "Long-standing, available in many regions." },
  { id: "kucoin", label: "KuCoin", note: "Wide token coverage." },
  { id: "okx", label: "OKX", note: "Good derivatives and spot." },
];

let ccxtModule = null;

/** Venue market definitions, reused so an order does not wait on a reload. */
const marketsCache = new Map();
const MARKETS_TTL_MS = 6 * 3600_000;

async function withMarkets(ex, key) {
  const held = marketsCache.get(key);
  if (held && Date.now() - held.at < MARKETS_TTL_MS) {
    ex.setMarkets(held.markets, held.currencies);
    return;
  }
  await ex.loadMarkets();
  marketsCache.set(key, { at: Date.now(), markets: ex.markets, currencies: ex.currencies });
}

/** The largest amount up to `amount` that every one of these exchanges accepts as it is. */
export async function commonAmount(raw, amount, exchangeIds, clients) {
  const testnet = config.network === "testnet";
  const symbol = tradingPair(raw);
  const exs = clients ?? (await Promise.all(exchangeIds.map(async (id) => {
    const ex = await getExchange(id, { testnet });
    await withMarkets(ex, `${id}:${testnet}`);
    return ex;
  })));
  let out = amount;
  // Cutting to one exchange's steps can break another's, so go round until nothing changes.
  for (let i = 0; i < 6; i++) {
    const before = out;
    for (const ex of exs) out = Number(ex.amountToPrecision(symbol, out));
    if (out === before) return out;
  }
  return 0;
}

/** Load the venue client ahead of the first order, so that order is not slow. */
export async function warmExchange(exchangeId = config.exchangeId) {
  const testnet = config.network === "testnet";
  const ex = await getExchange(exchangeId, { testnet });
  await withMarkets(ex, `${exchangeId}:${testnet}`);
}

/**
 * How far past the quoted price an order may fill. Orders are immediate-or-cancel
 * at this bound, so they fill now, fill partly, or do nothing. Nothing is ever
 * left resting on the book with no process watching it.
 */
const MAX_SLIPPAGE = 0.003;

/** Import CCXT on first use, never at boot. */
async function loadCcxt() {
  if (ccxtModule) return ccxtModule;
  try {
    const mod = await import("ccxt");
    ccxtModule = mod.default ?? mod;
    return ccxtModule;
  } catch (err) {
    throw new Error(`CCXT is not available: ${err.message}`);
  }
}

function isSupported(id) {
  return SUPPORTED_EXCHANGES.some((e) => e.id === id);
}

/**
 * Some exchanges hand out a multi-line key. A one-line text box, or copying it
 * from a file, turns its line breaks into spaces or a written-out "\n", and the
 * signature then fails. This puts it back the way it was issued.
 */
export function tidySecret(secret) {
  const m = String(secret).replace(/\\n/g, "\n").match(/-----BEGIN ([A-Z ]*PRIVATE KEY)-----([\s\S]*?)-----END \1-----/);
  if (!m) return secret;
  return `-----BEGIN ${m[1]}-----\n${m[2].replace(/\s+/g, "").match(/.{1,64}/g)?.join("\n") ?? ""}\n-----END ${m[1]}-----`;
}

/**
 * Binance lets an ordinary key only read, unless it is tied to a fixed server
 * address, and this app has none. A key whose secret half never leaves the app
 * may trade. So the app makes the pair: the person pastes the public half into
 * Binance, and brings back only the key's name.
 */
export const MAKES_KEY = ["binance"];
export async function makeKey(deviceId, exchangeId) {
  const fresh = crypto.generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }).trim();
  let secret;
  // Kept apart from the key in use, which goes on working until the new one is saved.
  // Asking again gives the same half, or one already pasted into the exchange would stop matching.
  await editSettings(deviceId, (s) => {
    const begun = s.exchange_keys?.[exchangeId];
    secret = (begun && decryptSecret(begun, deviceId)) || fresh;
    return secret === fresh ? { ...s, exchange_keys: { ...s.exchange_keys, [exchangeId]: encryptSecret(fresh, deviceId) } } : null;
  });
  return { public_key: crypto.createPublicKey(secret).export({ type: "spki", format: "pem" }).trim() };
}

/**
 * Read a device's stored credentials for one exchange and decrypt them.
 *
 * Returns a shape CCXT accepts directly, or null when the user has not
 * connected this venue. Never throws on missing credentials — that is a normal
 * state, not an error, and callers branch on it.
 */
export async function readCredentials(deviceId, exchangeId) {
  const settings = await getSettings(deviceId);
  const stored = settings?.exchanges?.[exchangeId];
  if (!stored?.apiKey || !stored?.apiSecret) return null;

  const apiKey = decryptSecret(stored.apiKey, deviceId);
  const apiSecret = decryptSecret(stored.apiSecret, deviceId);
  if (!apiKey || !apiSecret) return null;

  const creds = { apiKey: apiKey.trim(), secret: tidySecret(apiSecret) };
  // A passphrase is required by a few venues (OKX, KuCoin in some configs) and
  // rejected by others, so it is only passed when actually stored.
  if (stored.passphrase) {
    const p = decryptSecret(stored.passphrase, deviceId);
    if (p) creds.password = p;
  }
  return creds;
}

/**
 * Build a CCXT client for an exchange.
 *
 * Public by default: with no credentials it can read markets but cannot trade.
 * That is what lets the market-data paths use the same code path as trading
 * without any risk of an unauthenticated call.
 *
 * @param opts `{ apiKey, secret, password, testnet, timeoutMs }`
 */
export async function getExchange(exchangeId, opts = {}) {
  if (!isSupported(exchangeId)) {
    throw new Error(`${exchangeId} is not a supported exchange`);
  }
  const ccxt = await loadCcxt();
  if (typeof ccxt[exchangeId] !== "function") {
    throw new Error(`CCXT has no client for ${exchangeId}`);
  }
  return new ccxt[exchangeId]({
    apiKey: opts.apiKey,
    secret: opts.secret,
    password: opts.password,
    // The network comes from config, not from an implicit default.
    //
    // This used to be `opts.testnet !== false`, which meant *absent* testnet
    // implied sandbox — so any caller that did not explicitly pass `testnet:
    // false` traded against a sandbox while the app believed it was on mainnet.
    // An implicit default is the wrong shape for this: the caller should not
    // have to know that omitting a flag changes where money moves.
    options: {
      defaultType: "spot",
      sandbox: opts.testnet !== undefined ? Boolean(opts.testnet) : config.network === "testnet",
    },
    timeout: opts.timeoutMs ?? 10_000,
    enableRateLimit: true,
  });
}

/**
 * Check that credentials actually work, without trading anything.
 *
 * `fetchBalance` is a read-only authenticated call. It is the only safe way to
 * verify a key: a "test order" would place a real order on a venue without a
 * sandbox, which is exactly what a user testing their setup does not expect.
 */
export async function verifyConnection(deviceId, exchangeId) {
  const creds = await readCredentials(deviceId, exchangeId);
  if (!creds) {
    return { ok: false, reason: "no credentials stored for this exchange" };
  }
  // Follows config rather than forcing a sandbox. Forcing testnet here meant a
  // user with mainnet credentials had them verified against a sandbox, which
  // fails — a production API key does not authenticate on the testnet URL. The
  // check has to target the network the user actually trades on.
  const ex = await getExchange(exchangeId, { ...creds, testnet: config.network === "testnet" });
  try {
    const bal = await ex.fetchBalance();
    return {
      ok: true,
      exchange: exchangeId,
      // Asset names only. Never amounts, never the key, never a signature — a
      // balance check only needs to prove the key authenticates.
      assets: Object.keys(bal?.total ?? {}).filter((a) => Number(bal.total[a]) !== 0),
      sandbox: Boolean(ex.options?.sandbox),
      ...(await permissions(ex, exchangeId)),
    };
  } catch (err) {
    // CCXT errors are the most useful diagnostic available and are safe to
    // surface: they describe authentication and permission failures, never the
    // key itself.
    return { ok: false, reason: err.message ?? "connection failed" };
  }
}

/**
 * Place a real order on a connected exchange.
 *
 * Called only by the trade gate, and only after every prerequisite has passed.
 * The order of checks below is deliberate:
 *
 *   1. **Refuse without an explicit opt-in.** `allowLive` is passed by the gate,
 *      which sets it only when the device has separately confirmed live mode.
 *   2. **Refuse without stored credentials.** A missing key is the most common
 *      cause of a live order failing halfway, and a half-failed order is worse
 *      than a clean refusal.
 *   3. **Refuse if the circuit breaker is open.** Manual orders go through the
 *      kill switch too, otherwise the kill switch has a hole in it.
 *   4. **Normalise the symbol.** Most venue-specific failures are really
 *      symbol-format failures, and catching it here gives a clear error instead
 *      of an exchange-side rejection.
 *   5. **Apply the venue's precision and limit filters** before sending.
 *      Rounding to the venue's step size is free; a rejected order costs time
 *      and can leave a partial fill.
 *
 * Market orders carry real slippage risk on thin pairs, so the default is a
 * limit order with a bounded price. A market order needs an explicit flag.
 */
export async function placeOrder(deviceId, exchangeId, order, opts = {}) {
  if (!opts.allowLive) {
    return { ok: false, status: "refused", reason: "live trading is not enabled for this device" };
  }
  if (!isSupported(exchangeId)) {
    return { ok: false, status: "refused", reason: `${exchangeId} is not a supported exchange` };
  }
  if (!opts.breakerCanTrade) {
    return { ok: false, status: "refused", reason: "trading is halted by the safety circuit breaker" };
  }

  const symbol = tradingPair(order.symbol);
  if (!symbol) {
    return { ok: false, status: "refused", reason: `"${order.symbol}" is not a usable symbol` };
  }
  // Matched exactly, with no default. This used to fall through to "buy" for
  // anything that was not lower-case "sell", which turned every "SELL" plan
  // into a purchase.
  const side = String(order.side ?? "").toLowerCase();
  if (side !== "buy" && side !== "sell") {
    return { ok: false, status: "refused", reason: "side must be buy or sell" };
  }
  const slippage = opts.maxSlippage ?? MAX_SLIPPAGE;
  let amount = Number(order.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, status: "refused", reason: "amount must be a positive number" };
  }
  const type = order.type === "market" && opts.allowMarket ? "market" : "limit";
  const quoted = Number(order.price);
  if (type === "limit" && (!Number.isFinite(quoted) || quoted <= 0)) {
    return { ok: false, status: "refused", reason: "a limit order needs a price" };
  }

  const creds = await readCredentials(deviceId, exchangeId);
  if (!creds) {
    return { ok: false, status: "refused", reason: `no stored credentials for ${exchangeId}` };
  }

  const testnet = opts.testnet ?? config.network === "testnet";
  const ex = opts.client ?? (await getExchange(exchangeId, { ...creds, testnet }));
  let sent = false;
  try {
    if (!opts.client) await withMarkets(ex, `${exchangeId}:${testnet}`);
    const market = ex.market(symbol);
    amount = Number(ex.amountToPrecision(symbol, amount));
    const price =
      type === "limit"
        ? Number(ex.priceToPrecision(symbol, quoted * (side === "buy" ? 1 + slippage : 1 - slippage)))
        : undefined;
    if (!(amount > 0)) return { ok: false, status: "refused", reason: "order is smaller than this exchange's step size" };
    const minCost = market?.limits?.cost?.min;
    if (Number.isFinite(minCost) && amount * (price ?? quoted) < minCost) {
      return { ok: false, status: "refused", reason: `order is below this exchange's minimum (${minCost})` };
    }

    const params = type === "limit" ? { timeInForce: "IOC" } : {};
    // The venue rejects a repeat of the same id, so a retry cannot double-buy.
    if (order.clientOrderId) params.clientOrderId = order.clientOrderId;
    sent = true;
    let placed = await ex.createOrder(symbol, type, side, amount, price, params);
    // Several venues acknowledge with only an id; ask what actually happened.
    if (placed?.id && !Number.isFinite(placed.filled)) {
      placed = { ...placed, ...(await ex.fetchOrder(placed.id, symbol).catch(() => ({}))) };
    }
    const filled = Number.isFinite(placed?.filled) ? placed.filled : null;
    return {
      ok: true,
      status: filled === null ? "submitted" : filled > 0 ? "filled" : "unfilled",
      exchange: exchangeId,
      exchangeOrderId: placed?.id ?? null,
      symbol,
      side,
      type,
      amount,
      filled,
      price: placed?.average ?? placed?.price ?? price ?? null,
      fee: placed?.fee?.cost ?? null,
      feeCurrency: placed?.fee?.currency ?? null,
      timestamp: placed?.timestamp ?? Date.now(),
      simulated: testnet,
    };
  } catch (err) {
    // A timeout after sending is not a failure: the order may be live. Saying
    // "failed" would invite a retry and a second purchase.
    const uncertain = sent && /timeout|network|ECONN|not available/i.test(`${err?.constructor?.name} ${err?.message}`);
    return { ok: false, status: uncertain ? "unknown" : "failed", reason: err.message ?? "order failed" };
  }
}

/**
 * What an exchange actually filled, for an order it never confirmed. Read-only.
 * @returns `{ ok, amount, price }`, with the average price of what was filled
 */
export async function fetchFills(deviceId, exchangeId, { symbol, side, since, orderId = null, testnet }) {
  const creds = await readCredentials(deviceId, exchangeId);
  if (!creds) return { ok: false, amount: 0 };
  try {
    const ex = await getExchange(exchangeId, { ...creds, testnet: testnet ?? config.network === "testnet" });
    const trades = (await ex.fetchMyTrades(tradingPair(symbol), since, 50)).filter((t) => t.side === side && t.timestamp >= since && (!orderId || !t.order || t.order === orderId));
    const amount = trades.reduce((s, t) => s + t.amount, 0);
    return { ok: true, amount, price: amount ? trades.reduce((s, t) => s + t.amount * t.price, 0) / amount : null };
  } catch {
    return { ok: false, amount: 0 };
  }
}

/** Which assets are available on a connected exchange. Read-only. */
export async function fetchBalance(deviceId, exchangeId, opts = {}) {
  const creds = await readCredentials(deviceId, exchangeId);
  if (!creds) return { ok: false, reason: "no stored credentials" };
  const ex = await getExchange(exchangeId, { ...creds, testnet: opts.testnet ?? config.network === "testnet" });
  try {
    const bal = await ex.fetchBalance();
    return {
      ok: true,
      sandbox: Boolean(ex.options?.sandbox),
      // Asset names and amounts only. Never the API key, never a permissions
      // blob, and never a request signature.
      balances: Object.keys(bal?.total ?? {})
        .filter((a) => Number(bal.total[a]) !== 0)
        .map((asset) => ({ asset, free: Number(bal.free?.[asset] ?? 0), total: Number(bal.total[asset]) })),
    };
  } catch (err) {
    return { ok: false, reason: err.message ?? "balance fetch failed" };
  }
}

/** Read-only market ticker, used to sanity-check a symbol before trading. */
export async function fetchTicker(symbol) {
  const s = normaliseSymbol(symbol);
  if (!s) return null;
  // Never hardcoded to a sandbox. Testnet tickers cover a fraction of pairs and
  // quote different prices, so a sanity check against one would disagree with the
  // venue a real order would hit and quietly veto valid trades.
  const ex = await getExchange("binance", { testnet: config.network === "testnet" });
  try {
    const t = await ex.fetchTicker(s);
    return { symbol: s, last: t?.last ?? null, bid: t?.bid ?? null, ask: t?.ask ?? null };
  } catch {
    return null;
  }
}

/**
 * Normalise a symbol to CCXT's unified `BASE/QUOTE` form.
 *
 * Accepts the shapes the app actually produces — `BTCUSDT`, `BTC/USDT`,
 * `BTC-USDT` — and returns null rather than guessing when the quote currency is
 * genuinely ambiguous. Guessing would place an order on the wrong pair, which is
 * the single most expensive mistake this function could make.
 */
const KNOWN_QUOTES = ["USDT", "USDC", "BUSD", "FDUSD", "TUSD", "DAI", "USD", "BTC", "ETH", "EUR"];

export function normaliseSymbol(raw) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const s = raw.trim().toUpperCase().replace(/[^A-Z0-9/]/g, "");
  if (!s) return null;
  if (s.includes("/")) {
    const [base, quote] = s.split("/");
    return base && quote ? `${base}/${quote}` : null;
  }
  // Longest quote first, so BTCUSDT is not misread as BTC/USD + "T".
  for (const q of KNOWN_QUOTES) {
    if (s.endsWith(q) && s.length > q.length) return `${s.slice(0, -q.length)}/${q}`;
  }
  return null;
}

/**
 * The pair to trade for a symbol the app holds.
 *
 * App symbols are base assets ("SOL", "WBTC"), which `normaliseSymbol` rejects
 * or misreads because it expects a pair ("WBTC" parses as W/BTC). A bare base is
 * quoted in USDT; anything already carrying a dollar quote is parsed as a pair.
 */
export function tradingPair(raw) {
  if (typeof raw !== "string") return null;
  const s = raw.trim().toUpperCase();
  if (/[/-]/.test(s) || /.(USDT|USDC|FDUSD|USD)$/.test(s)) return normaliseSymbol(s);
  return /^[A-Z0-9]{1,15}$/.test(s) && !KNOWN_QUOTES.slice(0, 7).includes(s) ? `${s}/USDT` : null;
}

/** Whether a key may trade, and whether it may move money out. Null means the exchange does not say. */
export async function permissions(ex, id) {
  try {
    if (id === "binance") {
      const r = await ex.sapiGetAccountApiRestrictions();
      return { can_trade: Boolean(r.enableSpotAndMarginTrading), can_withdraw: Boolean(r.enableWithdrawals) };
    }
    if (id === "okx") {
      const perm = String((await ex.privateGetAccountConfig()).data?.[0]?.perm ?? "");
      if (perm) return { can_trade: perm.includes("trade"), can_withdraw: perm.includes("withdraw") };
    }
    if (id === "bybit") {
      const r = (await ex.privateGetV5UserQueryApi()).result;
      return { can_trade: String(r.readOnly) === "0" && (r.permissions?.Spot ?? []).includes("SpotTrade"), can_withdraw: (r.permissions?.Wallet ?? []).includes("Withdraw") };
    }
  } catch {
    // Knowing is a bonus; the connection itself has already been checked.
  }
  return { can_trade: null, can_withdraw: null };
}
