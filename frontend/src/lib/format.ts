export function fmtUsd(n?: number | null): string {
  if (n == null || Number.isNaN(n)) return "—";
  if (n >= 1000) return n.toLocaleString(undefined, { maximumFractionDigits: 0 });
  if (n >= 1) return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
  if (n >= 0.01) return n.toFixed(4);
  return n.toPrecision(3);
}

export function fmtPct(n?: number | null): string {
  if (n == null || Number.isNaN(n)) return "—";
  return `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`;
}

export function fmtCompact(n?: number | null): string {
  if (n == null) return "—";
  return Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(n);
}

export function shortAddr(a?: string | null): string {
  if (!a) return "";
  return a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a;
}

const STATUS: Record<string, string> = {
  filled_paper: "Practice trade",
  filled_live: "Bought or sold",
  submitting: "Sending",
  submitted_live: "Waiting for confirmation",
  closing: "Selling",
  settled: "Finished",
  unfilled_live: "Did not fill",
  live_failed: "Not placed",
  blocked: "Not placed",
  queued_live: "Live trading is off",
  closed_outside: "Moved out of the wallet",
};
export const tradeStatus = (s: string) => STATUS[s] ?? s;
export const tradeFailed = (o: { status: string }) => ["blocked", "live_failed", "queued_live", "unfilled_live"].includes(o.status);

/** Still holding the coin, or on the way in or out of it. */
export const isOpen = (o: { status: string }) => ["filled_paper", "filled_live", "submitting", "submitted_live", "closing"].includes(o.status);

/** A gain or loss with its sign in front: +$4.20, −₦3,000. */
export function fmtSigned(usd: number, amount: (n: number) => string): string {
  if (Math.abs(usd) < 0.005) return amount(0);
  return `${usd > 0 ? "+" : "−"}${amount(Math.abs(usd))}`;
}
