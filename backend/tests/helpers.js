/** Shared by tests that use pretend real money. */
import { loadState, saveState } from "../src/store.js";
import { setTester } from "../src/services/access.js";

/** Invite somebody, however many were invited before. */
export async function invite(id) {
  await saveState("testers", { ...(await loadState("testers")), [id]: "now" });
  await setTester(id, true);
  return id;
}
/** Somebody with this much money, all of it free, wherever they trade. */
export const rich = (usd = 10_000) => async () => ({ total_usd: usd, free_usd: usd, free: { cex: usd, dex: usd }, sources: [] });
