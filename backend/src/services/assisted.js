import { getSettings, updateRow, updateWhere } from "../store.js";
import { executeOrder } from "./executor.js";
import { marketSnapshot } from "./snapshot.js";

/**
 * Confirm-each-trade: the app proposes, the user presses Confirm.
 *
 * The app does the work of deciding what, when and how much; nothing is sent
 * until the user confirms that specific trade. If they walk away, nothing happens.
 */

export const PROPOSAL_STATUS = {
  /** Built, waiting for the user. (The stored value keeps its original name.) */
  PENDING: "pending_signature",
  /** The user pressed Confirm and the order is being sent. */
  CONFIRMING: "confirming",
  /** Confirmed, and the venue accepted it. */
  EXECUTED: "executed",
  /** The user declined, or the window lapsed. */
  DECLINED: "declined",
  /** Confirmed, but not placed. */
  FAILED: "failed",
  /** Expired before it was confirmed. */
  EXPIRED: "expired",
};

/**
 * How long a proposal stays signable.
 *
 * Short on purpose. A price forecast decays fast, and a proposal the user opens
 * after lunch is not the trade that was analysed. Expiry also bounds the damage
 * from a stale queue: the app cannot accumulate signable intents indefinitely and
 * surprise the user with a batch of old trades.
 */
const PROPOSAL_TTL_MS = 15 * 60_000;

/**
 * Build a proposal from a planned order.
 *
 * Note what is *not* here: no signing, no key material, no exchange call. This
 * function is pure — it converts a decision into something a human can read and
 * either approve or refuse. Keeping it pure is what makes the mode auditable; you
 * can replay any proposal and get the identical object.
 *
 * The `reason` fields exist because "the model said buy" is not consentable. The
 * user is being asked to authorise a specific transfer of a specific amount, and
 * the case for it has to be legible in one screen: what it believes, how sure it
 * is, how much it thinks the move is worth, and what it costs to act.
 */
export function buildProposal(plan, { probUp = null, confidence = null, model = null, expectedMove = null, costBps = 34 } = {}) {
  const now = Date.now();
  return {
    id: `prop_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    device_id: plan.device_id ?? null,
    symbol: plan.symbol,
    side: plan.side,
    amount: plan.amount,
    notional_usd: plan.notional_usd ?? null,
    limit_price: plan.limit_price ?? null,
    venue: plan.exchange_id ?? null,
    // Mint address, required to route an actual swap. A symbol is ambiguous across
    // chains and across thousands of long-tail tokens sharing a ticker, so the
    // proposal carries the address rather than making the wallet look it up later.
    token_mint: plan.token_mint ?? null,
    chain: plan.chain ?? null,
    status: PROPOSAL_STATUS.PENDING,
    created_at: new Date(now).toISOString(),
    expires_at: new Date(now + PROPOSAL_TTL_MS).toISOString(),
    rationale: {
      model,
      prob_up: probUp,
      confidence,
      expected_move: expectedMove,
      // The cost the user is about to pay, next to the move it is meant to
      // capture. If these are close, the trade is not worth making and the UI
      // should say so rather than presenting it as a normal opportunity.
      round_trip_cost_bps: costBps,
      edge_after_cost:
        Number.isFinite(expectedMove) && Number.isFinite(costBps)
          ? Number((expectedMove - costBps / 1e4).toFixed(6))
          : null,
    },
    // Everything needed to place exactly this trade once it is confirmed.
    plan,
    signature: null,
    venue_order_id: null,
    decided_at: null,
  };
}

/** Is this proposal still signable? */
export function isLive(proposal, now = Date.now()) {
  if (!proposal) return false;
  if (proposal.status !== PROPOSAL_STATUS.PENDING) return false;
  return Date.parse(proposal.expires_at) > now;
}

/**
 * Record the outcome of the human step.
 *
 * A decline is a first-class, recorded outcome and not a silent drop. How often a
 * user declines, and on which signals, is genuine information about whether the
 * app is proposing sensible things — it belongs in the ledger alongside fills.
 */
export function resolveProposal(proposal, outcome) {
  const { status, signature = null, venueOrderId = null, note = null } = outcome ?? {};
  if (!Object.values(PROPOSAL_STATUS).includes(status)) {
    throw new Error(`unknown proposal status: ${status}`);
  }
  return {
    ...proposal,
    status,
    signature,
    venue_order_id: venueOrderId,
    note,
    decided_at: new Date().toISOString(),
  };
}

/**
 * Whether a proposal is worth showing the user at all.
 *
 * Filters, in order of cost: dead proposals, ones the trade gate refused, and ones
 * whose expected move does not clear costs. The last is the important one — a user
 * signing every prompt is the whole failure mode of this mode, so the app should
 * propose less rather than more. If it asks constantly, they will stop reading.
 */
export function shouldPropose(proposal, { gate = null, expectedMove = null, costBps = 34 } = {}) {
  if (!isLive(proposal)) return { ok: false, why: "expired or already decided" };
  if (gate && gate.allowed === false) {
    return { ok: false, why: `trade gate: ${(gate.failures ?? []).map((f) => f.detail).join("; ")}` };
  }
  if (Number.isFinite(expectedMove) && expectedMove < costBps / 1e4) {
    return { ok: false, why: "expected move does not clear trading costs" };
  }
  return { ok: true };
}

/** How far the price may move between proposing and confirming. */
const MAX_CONFIRM_DRIFT = 0.02;

/**
 * The user pressed Confirm. The status change is the claim, so a double tap
 * places one order. A trade that could not be placed goes back to waiting, so
 * the user can fix the cause and try again until it expires.
 */
export async function confirmProposal(deviceId, id, { snapshotFn = marketSnapshot } = {}) {
  const [p] = await updateWhere("proposals", { id, device_id: deviceId, status: PROPOSAL_STATUS.PENDING }, { status: PROPOSAL_STATUS.CONFIRMING });
  if (!p) return { status: 409, error: "This trade was already decided." };
  const finish = (status, note) => updateRow("proposals", id, { status, note, decided_at: status === PROPOSAL_STATUS.PENDING ? null : new Date().toISOString() });
  try {
    if (!isLive({ ...p, status: PROPOSAL_STATUS.PENDING }) || !p.plan) {
      await finish(PROPOSAL_STATUS.EXPIRED, "expired before it was confirmed");
      return { status: 409, error: "This trade has expired. Prices move quickly, so the app will suggest a new one." };
    }
    // A practice trade must never be confirmed into a real one, or the other way round.
    const mode = p.plan.mode === "paper" ? "paper" : "live";
    if (((await getSettings(deviceId))?.trading_mode === "live" ? "live" : "paper") !== mode) {
      await finish(PROPOSAL_STATUS.EXPIRED, "you switched between practice and real money");
      return { status: 409, error: `This was suggested for ${mode === "live" ? "real" : "practice"} money, and you have switched since. It was not placed.` };
    }
    const dex = p.plan.venue === "dex";
    const now = await snapshotFn({ symbol: p.symbol, ...(dex ? { chain: p.chain, address: p.token_mint ?? undefined } : {}) });
    const price = Number(now?.price_usd);
    if (!(price > 0) || Math.abs(price / Number(p.limit_price) - 1) > MAX_CONFIRM_DRIFT) {
      await finish(PROPOSAL_STATUS.EXPIRED, "the price moved too far");
      return { status: 409, error: "The price has moved too far since this was suggested, so it was not placed." };
    }
    const qty = Number((p.plan.notional_usd / price).toFixed(8));
    const order = await executeOrder(deviceId, { ...p.plan, mode, limit_price: price, qty }, { confirmedByUser: true });
    const placed = /^(filled|submitted|settled|closing)/.test(order.status);
    await finish(placed ? PROPOSAL_STATUS.EXECUTED : PROPOSAL_STATUS.PENDING, order.note ?? null);
    return placed ? { order } : { status: 409, error: order.note ?? "The order was not placed.", order };
  } catch (err) {
    console.error("[proposals] confirm failed:", err.message);
    await finish(PROPOSAL_STATUS.FAILED, "something went wrong; check your trades before trying again");
    return { status: 500, error: "Something went wrong. Check your trades before trying again." };
  }
}
