/**
 * Paper trading engine — simulated fills at market price with configurable
 * slippage and taker fee. Produces labelled outcomes just like live orders
 * so the retrainer learns from both paper and live.
 */

export interface PaperPlan {
  symbol: string;
  chain: string;
  venue: "cex" | "dex";
  side: "BUY" | "SELL";
  qty: number;
  notional_usd: number;
  limit_price: number;
  stop_loss?: number | null;
  take_profit?: number | null;
  confidence: number;
  rationale: string;
  mode: "paper" | "live";
  model?: string | null;
  probability?: number | null;
  features?: number[] | null;
  horizon_ms?: number;
}

export interface PaperFill {
  status: "filled_paper";
  filled_price: number;
  filled_at: string;
  pnl_usd: number;
  note: string;
}

/**
 * Simulate a fill at the given mark price with slippage + fee.
 * Default slippage 3 bps, taker fee 10 bps.
 */
export function paperFill(
  plan: PaperPlan,
  markPrice: number,
  opts: { slippageBps?: number; feeBps?: number; horizonMs?: number } = {},
): PaperFill {
  const slippageBps = opts.slippageBps ?? 3;
  const feeBps = opts.feeBps ?? 10;

  // Apply slippage against the direction of the trade.
  const dir = plan.side === "BUY" ? 1 : -1;
  const slip = (slippageBps / 10000) * dir;
  const filledPrice = Number((markPrice * (1 + slip)).toFixed(8));

  // Net return after fees (measured when position closes).
  const pnlUsd = 0; // realised on settle, not at fill

  return {
    status: "filled_paper",
    filled_price: filledPrice,
    filled_at: new Date().toISOString(),
    pnl_usd: pnlUsd,
    note: `paper fill at ${filledPrice.toFixed(2)} (${slippageBps}bps slippage, ${feeBps}bps fee)`,
  };
}

/** Default horizon: 24h in ms. */
export const DEFAULT_HORIZON_MS = 24 * 60 * 60 * 1000;
