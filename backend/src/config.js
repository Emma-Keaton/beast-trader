import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Tiny .env loader (no dependency) — loads backend/.env then repo-root .env
function loadEnv(file) {
  try {
    const txt = fs.readFileSync(file, "utf8");
    for (const line of txt.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  } catch {
    /* file optional */
  }
}
loadEnv(path.join(__dirname, "..", ".env"));
loadEnv(path.join(__dirname, "..", "..", ".env"));

/** Vercel sets this. Its filesystem is read-only apart from /tmp. */
const onVercel = Boolean(process.env.VERCEL);
const https = (v) => (/^https:\/\//.test(v ?? "") ? v.replace(/\/+$/, "") : "");
const list = (v) => String(v || "").split(",").map((x) => x.trim()).filter(Boolean);

export const config = {
  onVercel,
  production: onVercel || process.env.NODE_ENV === "production",
  /** Browser origins allowed to call the API, comma separated. */
  corsOrigins: list(process.env.CORS_ORIGINS),
  /** Shared secret for the scheduler (Supabase pg_cron) calling /api/cron/*. */
  cronSecret: process.env.CRON_SECRET || "",
  /** This server's own address. Vercel provides its production domain. */
  publicUrl: https(process.env.PUBLIC_URL) || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : ""),
  telegram: {
    /** Where the Mini App lives. Defaults to the first allowed web origin. */
    webAppUrl: https(process.env.WEB_APP_URL) || https(list(process.env.CORS_ORIGINS)[0]),
    botToken: process.env.BOT_TOKEN || "",
    /** Echoed by Telegram in a header on every webhook call. */
    webhookSecret: process.env.TELEGRAM_WEBHOOK_SECRET || "",
    adminIds: list(process.env.ADMIN_CHAT_IDS),
  },
  /**
   * Optional language model for signals the rule parser cannot read.
   * Any OpenAI-compatible endpoint: Groq's free tier, OpenRouter, or a
   * self-hosted Ollama / vLLM. Unset means rules only.
   */
  llm: {
    baseUrl: (process.env.LLM_BASE_URL || "").replace(/\/+$/, ""),
    apiKey: process.env.LLM_API_KEY || "",
    model: process.env.LLM_MODEL || "",
    timeoutMs: Number(process.env.LLM_TIMEOUT_MS || 4000),
  },
  /**
   * Trading wallets for on-chain coins. All six come from `npm run privy:setup`;
   * with any missing, on-chain trades stay in practice mode.
   */
  privy: {
    appId: process.env.PRIVY_APP_ID || "",
    appSecret: process.env.PRIVY_APP_SECRET || "",
    authorizationKey: process.env.PRIVY_AUTHORIZATION_KEY || "",
    signerId: process.env.PRIVY_SIGNER_ID || "",
    policies: { ethereum: process.env.PRIVY_POLICY_EVM || "", solana: process.env.PRIVY_POLICY_SOLANA || "" },
  },
  jupiterApiKey: process.env.JUPITER_API_KEY || "",
  /** Your own chain connections, tried before the free public ones. */
  rpc: Object.fromEntries(
    Object.entries({ solana: "SOLANA", ethereum: "ETH", base: "BASE", arbitrum: "ARBITRUM", bsc: "BSC", polygon: "POLYGON", avalanche: "AVALANCHE" }).map(([chain, name]) => [chain, https(process.env[`${name}_RPC_URL`] || "")]),
  ),
  port: Number(process.env.PORT || 8787),
  jwtSecret: process.env.JWT_SECRET || crypto.randomBytes(32).toString("hex"),
  jwtTtlDays: 30,
  supabaseUrl: process.env.SUPABASE_URL || "",
  supabaseKey: process.env.SUPABASE_SERVICE_ROLE_KEY || "",
  pollIntervalMs: Number(process.env.POLL_INTERVAL_MS || 30_000),
  refreshThrottleMs: Number(process.env.REFRESH_THROTTLE_MS || 15_000),
  // How often the app re-evaluates its models against settled paper calls.
  // Deliberately slow: each cycle may retrain, and retraining is far more
  // expensive than a poll. Six hours also keeps it well clear of the cooldown
  // in retrain.js.
  improveIntervalMs: Number(process.env.IMPROVE_INTERVAL_MS || 6 * 3600_000),
  // The auto-executor sweeps every chain's top performers. Slower than the
  // 30s market poller on purpose: a sweep costs real API quota across eight
  // chains, and a candidate worth buying now is usually still worth buying in
  // ten minutes. Scanning faster burns the rate limit and duplicates decisions.
  autoExecIntervalMs: Number(process.env.AUTOEXEC_INTERVAL_MS || 10 * 60_000),
  tradingMode: process.env.TRADING_MODE === "live" ? "live" : "paper",
  coingeckoKey: process.env.COINGECKO_API_KEY || "",
  // Optional. When set, CoinMarketCap is queried on the official keyed Pro API
  // (higher rate limits, cleaner data). When absent — or once the monthly
  // credit budget is spent — the keyless public API is used instead, so the app
  // is fully functional either way and the free key cannot be exhausted.
  cmcApiKey: process.env.CMC_API_KEY || "",
  // Credits per month this key may spend. The free Hobby plan allows 10,000;
  // the default leaves 20% headroom. Raise it when you upgrade the plan.
  cmcMonthlyCreditBudget: Number(process.env.CMC_MONTHLY_CREDIT_BUDGET || 10_000),
  fxApiKey: process.env.FX_API_KEY || "",
  /**
   * Optional Helius key for the whale flow collector (`whalewatch.js`).
   *
   * Empty means the collector is off and the app is unchanged — flows are
   * additive training material, never a dependency. When set, every call
   * through it still spends the local rate/credit budgets first: the free
   * plan's 1,000,000 monthly credits are a hard cliff, not a suggestion.
   */
  heliusApiKey: process.env.HELIUS_API_KEY || "",
  autoTradeMinConfidence: Number(process.env.AUTO_TRADE_MIN_CONFIDENCE || 0.65),
  maxOrderUsd: Number(process.env.MAX_ORDER_USD || 100),
  /**
   * How often the DEX observation collector runs.
   *
   * The floor is the quota, not preference. Each Solana tick spends three
   * DexScreener calls (one per pair query), so 60s costs 3/min against a 300/min
   * limit — about 1% of budget. A 30s default would double that for data feeding
   * a trend feature measured in hours, so 60s is the honest default.
   *
   * Raising it is the first thing to try if the collector ever starts eating
   * quota; `quotaStatus()` shows it degrading before that becomes a problem.
   */
  dexWatchIntervalMs: Number(process.env.DEX_WATCH_INTERVAL_MS || 60_000),
  /**
   * How often the whale flow collector runs.
   *
   * Ten minutes because it is the most expensive collector per tick: three
   * mints × (1 enhanced-transaction call at 10 credits + a price lookup)
   * ≈ 30 credits and 6 requests. At this cadence a month costs ~130k of the
   * 1M allowance — about 13%, leaving the rest of the app Helius headroom.
   *
   * Whale flows are discrete events measured in hours, not seconds; a
   * faster tick finds the same transfers and just spends more credits
   * re-reading them (they de-duplicate by signature anyway).
   */
  whaleWatchIntervalMs: Number(process.env.WHALE_WATCH_INTERVAL_MS || 10 * 60_000),
  /**
   * Which venue live orders go to when a plan does not name one.
   *
   * `exchange.js` supports several (`SUPPORTED_EXCHANGES`); this picks the
   * deployment default so a single-venue setup needs no per-order plumbing.
   * A plan carrying its own `exchange_id` always wins.
   */
  exchangeId: process.env.EXCHANGE_ID || "binance",
  /**
   * Which network live orders go to: "mainnet" (real funds) or "testnet".
   *
   * Mainnet is the default as requested. It is only ever consulted for orders
   * that have already cleared the promotion gate, the per-device consent, the
   * deployment kill switch and the trade gate — this setting chooses *where*
   * a permitted trade executes, it does not decide whether it may exist.
   */
  network: process.env.NETWORK === "testnet" ? "testnet" : "mainnet",
  /**
   * Where local JSON state lives: store.json, the model, scoreboard, strategies
   * and cached history.
   *
   * Overridable so the test suite can point somewhere disposable. Without this,
   * tests wrote into the same `backend/data/` a running server uses — so a test
   * run could corrupt a real paper track record, and a leftover entry from an
   * interrupted run (a half-written challengers.json) failed the *next* run with
   * a misleading assertion error. `.env.test` sets DATA_DIR to `.test-data`.
   *
   * A relative DATA_DIR resolves against the backend root, not the process cwd,
   * so `npm test` and `node --test tests/x.js` land in the same place.
   */
  dataDir: process.env.DATA_DIR
    ? path.resolve(path.join(__dirname, ".."), process.env.DATA_DIR)
    : onVercel
      ? "/tmp/beast-data"
      : path.join(__dirname, "..", "data"),
  /** Trained models ship with the deployment, so they are read from the bundle. */
  modelsDir:
    onVercel && !process.env.DATA_DIR
      ? path.join(__dirname, "..", "data", "models")
      : null,
};
config.modelsDir ??= path.join(config.dataDir, "models");

/**
 * Settings a public deployment cannot safely run without.
 *
 * JWT_SECRET matters twice: it signs sessions and derives the key that encrypts
 * exchange credentials. The random development fallback differs per process, so
 * on serverless every cold start would log users out and orphan their keys.
 */
export function productionProblems() {
  if (!config.production) return [];
  const out = [];
  if ((process.env.JWT_SECRET || "").length < 32) out.push("JWT_SECRET must be set to at least 32 characters");
  if (!config.supabaseUrl || !config.supabaseKey) out.push("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set");
  if (config.cronSecret.length < 16) out.push("CRON_SECRET must be set to at least 16 characters");
  if (!config.corsOrigins.length) out.push("CORS_ORIGINS must list the web app's origin");
  if (config.telegram.botToken && config.telegram.webhookSecret.length < 16) {
    out.push("TELEGRAM_WEBHOOK_SECRET must be set when BOT_TOKEN is");
  }
  return out;
}

export const usingSupabase = Boolean(config.supabaseUrl && config.supabaseKey);
