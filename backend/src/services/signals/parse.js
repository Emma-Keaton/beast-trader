/**
 * Free text in, one fixed structure out. Pure, no network, microseconds.
 *
 * Every number is taken from beside its own label ("SL 142", "TP1: 160"). The
 * obvious shortcut, reading numbers in order as entry/stop/target, turns
 * "BTC long 10x, entry 60000" into an entry of 10.
 *
 * What cannot be read is null and named in `missing`. Nothing is guessed,
 * because the consumer of this structure places orders.
 */

export const KINDS = ["trade", "whale", "news", "none"];

/** Words that look like tickers in signal posts but are not coins. */
const NOT_SYMBOLS = new Set(
  ("USD USDT USDC BUSD FDUSD DAI TP SL RR ROI PNL ATH ATL DCA CEX DEX AI NFT ETF SEC CEO CPI FOMC GM GN " +
    "BUY SELL LONG SHORT ENTRY ENTER EXIT STOP LOSS TAKE PROFIT TARGET TARGETS SPOT FUTURES LEVERAGE CROSS ISOLATED " +
    "NOW ZONE PRICE MARKET LIMIT SIGNAL ALERT NEW HOT VIP THE AND FOR WITH FROM NEWS WHALE TIME CHART CLOSE OPEN " +
    "ABOVE BELOW LOW HIGH RISK HOLD CALL MOON PUMP DUMP BULLISH BEARISH UPDATE HIT DONE ALL IN ON AT TO OF IS IT").split(" "),
);
/** Bare tickers accepted without a $ or a /USDT, because they are unambiguous. */
const MAJORS = "BTC ETH SOL BNB XRP ADA AVAX DOGE LINK DOT LTC BCH TRX TON SUI APT ARB PEPE BONK WIF JUP INJ TIA SEI AAVE UNI ATOM FIL HBAR XLM RENDER ONDO ENA HYPE WLD FLOKI SHIB";
const NAMES = { BITCOIN: "BTC", ETHEREUM: "ETH", ETHER: "ETH", SOLANA: "SOL", DOGECOIN: "DOGE", RIPPLE: "XRP", CARDANO: "ADA", AVALANCHE: "AVAX", CHAINLINK: "LINK" };
const CHAINS = [
  ["solana", /\bsolana\b|\bon sol\b|raydium|jupiter|pump\.?fun/i],
  ["base", /\bon base\b|\bbase (?:chain|network)\b|aerodrome/i],
  ["bsc", /\bbsc\b|\bbnb chain\b|pancakeswap/i],
  ["arbitrum", /\barbitrum\b|\bon arb\b/i],
  ["polygon", /\bpolygon\b/i],
  ["ethereum", /\berc-?20\b|\bon eth(?:ereum)?\b|uniswap/i],
];

const NUM = String.raw`\$?\s*(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)\s*([kK])?(?![\w%])`;
const toNum = (n, k) => Number(n.replace(/,/g, "")) * (k ? 1000 : 1);
const SEP = String.raw`\s*(?:price|zone|area|range|at|is|@|:|=|-|–|—|➡️?|→)*\s*`;

function after(text, label, max = 1) {
  const m = new RegExp(`(?:${label})${SEP}${NUM}`, "i").exec(text);
  if (!m) return [];
  const out = [toNum(m[1], m[2])];
  let rest = text.slice(m.index + m[0].length);
  const more = new RegExp(String.raw`^\s*(?:-|–|—|to|/|,|\||&|and)\s*${NUM}`, "i");
  for (let n; out.length < max && (n = more.exec(rest)); rest = rest.slice(n[0].length)) out.push(toNum(n[1], n[2]));
  return out.filter((x) => x > 0);
}

function findSymbol(text) {
  const ok = (s) => {
    const u = s?.toUpperCase();
    return u && /[A-Z]/.test(u) && !NOT_SYMBOLS.has(u) ? u : null;
  };
  const tries = [
    /\b([A-Za-z0-9]{2,12})\s?[/_-]\s?(?:USDT|USDC|USD|BUSD|PERP)\b/g,
    /\b([A-Z0-9]{2,12})(?:USDT|USDC)(?:\.P)?\b/g,
    /\$([A-Za-z][A-Za-z0-9]{1,11})\b/g,
    /#([A-Za-z][A-Za-z0-9]{1,11})\b/g,
  ];
  for (const re of tries) {
    for (const m of text.matchAll(re)) {
      const s = ok(m[1]?.replace(/(?<=\w{2})(?:USDT|USDC|USD)$/i, ""));
      if (s) return s;
    }
  }
  const major = new RegExp(`\\b(${MAJORS.replace(/ /g, "|")})\\b`).exec(text);
  if (major) return major[1];
  const name = new RegExp(`\\b(${Object.keys(NAMES).join("|")})\\b`, "i").exec(text);
  return name ? NAMES[name[1].toUpperCase()] : null;
}

const MY_BUY = /(?:^|\n|\b(?:i|we|i'?ve)\s+)\s*(?:just\s+)?(?:bought|aped|top[\s-]?blasted|grabbed|loaded|added|buying|aping)\b/i;

/** Direction, or null when absent or when the text argues both ways. */
function findSide(text, address) {
  // "i just aped $ember" is a call only when it names the exact coin. Without
  // that it may be a story, and "MicroStrategy bought" is somebody else's trade.
  if (address && MY_BUY.test(text) && !/\b(?:sell|selling|sold|short|shorting)\b/i.test(text)) return "buy";
  // "stop loss" and "take profit" are parts of any trade, not directions.
  const t = text.replace(/stop[\s-]*loss|take[\s-]*profit|short[\s-]*term|long[\s-]*term|sell[\s-]*(?:targets?|zone|wall)|buy[\s-]*(?:zone|wall|targets?)/gi, " ");
  if (/\b(?:don'?t|do not|never|avoid|not)\s+(?:\w+\s+)?(?:buy|long|sell|short)/i.test(t)) return null;
  const buy = /\b(?:buy|buying|long|longing|bid|accumulate)\b|🟢/i.test(t);
  const sell = /\b(?:sell|selling|short|shorting)\b|🔴/i.test(t);
  return buy === sell ? null : buy ? "buy" : "sell";
}

function findWhale(text) {
  if (!/whale|transferred|\bmoved\b|inflow|outflow|🐋|🚨\s*[\d,]+/i.test(text)) return null;
  const usd =
    /\(?\s*\$?([\d,]+(?:\.\d+)?)\s*(million|billion|[mbk])?\s*USD\b/i.exec(text) ??
    /\$\s?([\d,]+(?:\.\d+)?)\s*(million|billion|[mbk])?\b/i.exec(text);
  if (!usd) return null;
  const mult = { k: 1e3, m: 1e6, million: 1e6, b: 1e9, billion: 1e9 }[usd[2]?.toLowerCase()] ?? 1;
  const EX = "binance|coinbase|kraken|okx|bybit|kucoin|bitfinex|gate|exchange";
  const flow = new RegExp(`\\bto\\s+(?:an?\\s+)?#?(?:${EX})`, "i").test(text) || /inflow/i.test(text)
    ? "inflow"
    : new RegExp(`\\bfrom\\s+(?:an?\\s+)?#?(?:${EX})`, "i").test(text) || /outflow/i.test(text)
      ? "outflow"
      : "transfer";
  return { amount_usd: Number(usd[1].replace(/,/g, "")) * mult, flow };
}

/**
 * Posts celebrating or closing an earlier call. They name the coin, the
 * direction and the targets just like a new call does, and arrive after the move.
 */
const any = (...parts) => new RegExp(parts.join("|"), "i");
const OVER = any(
  String.raw`\b(?:tp|target|take[\s-]*profit|sl|stop(?:[\s-]*loss)?|entry|entries)s?\s*#?\d*\s*[-:–]?\s*(?:is |was |has been |have been |got |all )?(?:hit|reached|done|achieved|smashed|completed|destroyed|filled)\b`,
  String.raw`\b(?:hit|reached|smashed|achieved|completed)\s+(?:our |the |its |all |first |second |third |final |full )*(?:tp|targets?|take[\s-]*profit|stop)\b`,
  String.raw`\b(?:tp|targets?)\s*#?\d*\s*[:=-]?\s*\$?[\d.,]+\s*\$?\s*(?:✅|✔|☑)`,
  String.raw`\b(?:stopped out|trade (?:closed|result)|signal (?:closed|result))\b`,
);
/** Also said beside real calls ("move the stop to entry after the first target"), so a full set of levels outweighs these. */
const MAYBE_OVER = any(
  String.raw`\bprofits?\s*[:=]?\s*\+?\d+(?:\.\d+)?\s*%|\d\s*%\s*(?:\+\s*)?(?:profits?|gains?|roi|loss)\b`,
  String.raw`\b(?:profits?|gains?)\s+(?:booked|secured|made|taken|so far)|\b(?:booked|secured|locked)\s+(?:\w+ ){0,2}(?:profits?|gains?)\b`,
  String.raw`\b(?:closed? (?:at|this|all|now|manually|\d+\s*%)|move (?:your |the )?(?:sl|stop)|sl moved|break[\s-]?even|cancell?ed|(?:we|i) (?:called|predicted|shared|gave))\b`,
);
export const isRecap = (text, full = false) => OVER.test(text) || (!full && MAYBE_OVER.test(text));

export function parseSignal(input) {
  const text = String(input ?? "").replace(/[\u200b-\u200f\ufeff*_`]/g, "").slice(0, 4000);
  const address =
    /\b0x[a-fA-F0-9]{40}\b/.exec(text)?.[0] ?? /\b[1-9A-HJ-NP-Za-km-z]{43,44}\b/.exec(text)?.[0] ?? null;
  const body = (address ? text.replaceAll(address, " ") : text)
    // "TP1: 160" and "Target 2 172" number their targets. Drop the numbering so
    // it can never be read as a price.
    .replace(/\b(tp|targets?|take[\s-]*profits?)\s*#?[1-9](?=\s*[:=@)]|\s*[-–—.]\s|\s+\$?\d)/gi, "$1 ")
    // Lists: "Targets:\n1)🟩 25.00\n2)🟩 25.25" and "Targets: • 32 • 33".
    .replace(/(^|\n)[^\S\n]*1\s*[).][^\S\n]*[^\w\s.$]*[^\S\n]*(?=\$?\.?\d)/g, " ")
    .replace(/(^|\n)[^\S\n]*[2-9]\s*[).][^\S\n]*[^\w\s.$]*[^\S\n]*(?=\$?\.?\d)/g, ", ")
    .replace(/([:?]\s*)[•▪●]\s*(?=\$?\.?\d)/g, "$1")
    .replace(/\s*[•▪●]\s*(?=\$?\.?\d)/g, ", ");
  const chain = CHAINS.find(([, re]) => re.test(text))?.[0] ?? null;

  const side = findSide(body, address);
  const whale = side ? null : findWhale(body);
  const targets = [];
  for (const m of body.matchAll(new RegExp(String.raw`\b(?:tp|target|take[\s-]*profit)s?${SEP}${NUM}`, "gi"))) targets.push(toNum(m[1], m[2]));
  const list = after(body, String.raw`\b(?:tps|targets?|take[\s-]*profits?|tp)`, 6);

  const named = after(body, String.raw`\b(?:entry|entries|enter|cmp)(?:\s+(?:zone|price|targets?|now|at))*`, 2);
  // "Buy 60000" is a price. "LONG\n3 agents agree" and "buy 2 coins" are not.
  const counted = body.replace(/\b(buy|sell|long|short|limit)\b([^\S\n]*\n\s*|\s+)(\d{1,3})(?=\s+(?!to\b|and\b|or\b|sl\b|tp\b|stop|target|usdt?\b)[a-z]{2})/gi, "$1 ");
  const entry = named.length ? named : after(counted, String.raw`\b(?:buy|sell|long|short|limit)(?:\s+(?:zone|price|now|at))*|@`, 2);
  const stop = after(body, String.raw`\b(?:sl|stop[\s-]*loss|stop|invalidation)`)[0] ?? null;
  const goals = [...new Set([...targets, ...list])];
  // A long text with no price levels is a story about a trade, not an instruction to make one.
  const talk = !entry.length && stop === null && !goals.length && body.length > 160;
  const over = isRecap(body, entry.length > 0 && stop !== null && goals.length > 0);

  return normalise({
    kind: whale ? "whale" : side && !over && !talk ? "trade" : /\b(?:listing|partnership|announce|mainnet|airdrop|hack|exploit|etf|regulat)/i.test(body) || talk ? "news" : "none",
    symbol: findSymbol(body),
    side,
    chain,
    address,
    entry,
    stop_loss: stop,
    take_profits: goals,
    timeframe: /\bscalp|\b(?:1|3|5|15)\s?m(?:in)?\b(?!\s*(?:mc|mcap|market))/i.test(body)
      ? "scalp"
      : /\bswing\b|\b(?:1d|1w|daily|weekly)\b/i.test(body)
        ? "swing"
        : /\bintraday\b|\bday trade\b|\b(?:1|2|4)h\b/i.test(body)
          ? "day"
          : null,
    whale,
  }, "rules");
}

/**
 * Enforce the structure and its internal logic, whoever produced it.
 *
 * Rules and model output both pass through here, so nothing downstream needs to
 * know which one ran. Levels on the wrong side of the entry are dropped and
 * lower `clarity`: a long with its stop above entry was misread or mistyped.
 */
export function normalise(raw, parser) {
  const pos = (x) => (Number.isFinite(Number(x)) && Number(x) > 0 && x !== null && x !== "" ? Number(x) : null);
  const nums = (a) => (Array.isArray(a) ? a : [a]).map(pos).filter((x) => x !== null);
  const kind = KINDS.includes(raw?.kind) ? raw.kind : "none";
  const symbol = /^[A-Z0-9]{2,12}$/.test(String(raw?.symbol ?? "").toUpperCase()) ? String(raw.symbol).toUpperCase() : null;
  const side = raw?.side === "buy" || raw?.side === "sell" ? raw.side : null;
  const entry = nums(raw?.entry).slice(0, 2).sort((a, b) => a - b);
  let stop = pos(raw?.stop_loss);
  let tps = nums(raw?.take_profits).slice(0, 6);
  const warnings = [];

  if (side) {
    const ref = entry.length ? entry.reduce((a, b) => a + b, 0) / entry.length : null;
    const good = (x, up) => ref === null || (up ? x > ref : x < ref);
    if (stop !== null && !good(stop, side === "sell")) {
      warnings.push("stop loss is on the wrong side of the entry");
      stop = null;
    }
    const kept = tps.filter((x) => good(x, side === "buy"));
    if (kept.length < tps.length) warnings.push("a target is on the wrong side of the entry");
    tps = kept.sort((a, b) => (side === "buy" ? a - b : b - a));
  }

  const missing = [];
  if (!symbol) missing.push("symbol");
  if (kind === "trade") {
    if (!side) missing.push("side");
    if (!entry.length) missing.push("entry");
    if (stop === null) missing.push("stop_loss");
    if (!tps.length) missing.push("take_profits");
  }
  // How completely the message specifies a trade. Not a chance of profit.
  let clarity = 0;
  if (kind === "trade" && symbol && side) {
    clarity = 0.55 + (entry.length ? 0.15 : 0) + (stop !== null ? 0.15 : 0) + (tps.length ? 0.15 : 0) - 0.2 * warnings.length;
  } else if (kind === "whale" && symbol) clarity = 0.6;

  return {
    v: 1,
    kind,
    symbol,
    side,
    chain: raw?.chain ?? null,
    address: raw?.address ?? null,
    entry,
    stop_loss: stop,
    take_profits: tps,
    timeframe: ["scalp", "day", "swing"].includes(raw?.timeframe) ? raw.timeframe : null,
    whale: raw?.whale ?? null,
    clarity: Number(Math.max(0, clarity).toFixed(2)),
    missing,
    warnings,
    parser,
  };
}
