/**
 * CEX execution via CCXT (lazy-loaded).
 *
 * Spot-only, no withdrawal path. Credentials are read per-chat from encrypted
 * storage and never cached beyond a single request.
 */

let ccxtModule: any = null;

async function loadCcxt() {
  if (ccxtModule) return ccxtModule;
  const mod = await import("ccxt");
  ccxtModule = mod.default ?? mod;
  return ccxtModule;
}

const SUPPORTED_EXCHANGES = ["binance", "coinbase", "bybit", "okx", "kraken", "kucoin"];

export function isSupportedExchange(id: string): boolean {
  return SUPPORTED_EXCHANGES.includes(id);
}

/** Read decrypted credentials for a chat+exchange. */
export async function readCexCredentials(
  chatId: string,
  exchangeId: string,
  decryptFn: (ciphertext: string, chatId: string) => string | null,
): Promise<{ apiKey: string; secret: string; password?: string } | null> {
  // This is called from the route layer which has access to getSettings.
  // We expect the caller to pass decrypted credentials or a decrypt function.
  return null; // placeholder — wired in route layer
}

/** Build a CCXT client for an exchange. */
export async function buildCexClient(
  exchangeId: string,
  opts: {
    apiKey?: string;
    secret?: string;
    password?: string;
    testnet?: boolean;
    timeoutMs?: number;
  },
) {
  const ccxt = await loadCcxt();
  if (!isSupportedExchange(exchangeId)) {
    throw new Error(`${exchangeId} is not a supported exchange`);
  }
  if (typeof ccxt[exchangeId] !== "function") {
    throw new Error(`CCXT has no client for ${exchangeId}`);
  }
  return new ccxt[exchangeId]({
    apiKey: opts.apiKey,
    secret: opts.secret,
    password: opts.password,
    options: { defaultType: "spot", sandbox: opts.testnet ?? false },
    timeout: opts.timeoutMs ?? 10_000,
    enableRateLimit: true,
  });
}

/** Place a spot order on a CEX. */
export async function placeCexOrder(
  client: any,
  order: {
    symbol: string;
    side: "buy" | "sell";
    type: "market" | "limit";
    amount: number;
    price?: number;
  },
) {
  const request: any = {
    symbol: order.symbol,
    type: order.type,
    side: order.side,
    amount: order.amount,
  };
  if (order.type === "limit" && order.price) request.price = order.price;
  const placed = await client.createOrder(request);
  return {
    ok: true,
    status: placed?.status ?? "submitted",
    exchangeOrderId: placed?.id ?? null,
    symbol: request.symbol,
    side: request.side,
    type: order.type,
    amount: request.amount,
    price: request.price ?? placed?.price ?? null,
    fee: placed?.fee?.cost ?? null,
    feeCurrency: placed?.fee?.currency ?? null,
    timestamp: placed?.timestamp ?? Date.now(),
    simulated: false,
  };
}

export { SUPPORTED_EXCHANGES };
