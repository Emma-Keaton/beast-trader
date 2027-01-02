/**
 * The admin area. Anyone else gets the same answer as for a page that does not
 * exist, so its presence is not given away. Keys, passwords and wallet details
 * are never part of an answer.
 */
import { Router } from "express";
import { ah } from "./index.js";
import { rateLimit } from "../core/ratelimit.js";
import { isAdmin, record, setBlocked, setTester } from "../services/access.js";
import { DAILY, createFeeWallet, feeWalletView, setDailyLimit } from "../services/onchain/feewallet.js";
import { walletEnabled } from "../services/onchain/wallet.js";
import { decisions, overview, trades, users } from "../services/admin.js";
import { JOBS, alertAdmins, pauseJob, runJob } from "../services/jobs.js";
import { clearStops, setKillSwitch, stops } from "../services/safety.js";
import { SWITCHES, setSwitch } from "../services/switches.js";
import { setStrategyForAll } from "../services/lab.js";
import { strategyOf } from "../ml/lab/strategies.js";
import { editSettings, findRows } from "../store.js";

export const adminRouter = Router();
const DAY_S = 86_400;

adminRouter.use((req, res, next) => {
  if (!isAdmin(req.deviceId)) return res.status(404).json({ error: "not found" });
  // Opening the app from the bot signs in afresh, so an old session is not enough here.
  if (!(Date.now() / 1000 - req.signedInAt < DAY_S)) return res.status(401).json({ error: "Please open the app from the bot again." });
  next();
});
adminRouter.use(rateLimit({ max: 60, key: (req) => req.deviceId }));

adminRouter.get("/overview", ah(async (_req, res) => res.json(await overview())));
adminRouter.get("/users", ah(async (_req, res) => res.json(await users())));
adminRouter.get("/trades", ah(async (req, res) => res.json(await trades(req.query.mode === "live" ? "live" : req.query.mode === "paper" ? "paper" : null))));
adminRouter.get("/decisions", ah(async (_req, res) => res.json(await decisions())));
adminRouter.get("/log", ah(async (_req, res) => res.json(await findRows("admin_log", {}, { limit: 100 }))));

const SAFETY = {
  stop: (by) => setKillSwitch(true, by, "paused by the admin"),
  stop_all: (by) => setKillSwitch(true, by, "everything is stopped by the admin", { exits: true }),
  resume: (by) => setKillSwitch(false, by),
};
adminRouter.post("/safety", ah(async (req, res) => {
  const { action, id } = req.body ?? {};
  if (action === "clear") {
    if (!stops().some((s) => s.id === id)) return res.status(400).json({ error: "no such safety stop" });
    await clearStops(id);
  } else {
    if (!Object.hasOwn(SAFETY, String(action))) return res.status(400).json({ error: "action must be stop, stop_all, resume or clear" });
    await SAFETY[action](req.deviceId);
  }
  await record(req.deviceId, `safety:${action}`, id ?? null);
  res.json({ ok: true });
}));

/** Open or close real money for the whole app. Nobody's own choice is changed. */
adminRouter.put("/real-money/:name", ah(async (req, res) => {
  const { name } = req.params;
  const { on, confirm } = req.body ?? {};
  if (!SWITCHES.includes(name)) return res.status(404).json({ error: "no such switch" });
  if (typeof on !== "boolean") return res.status(400).json({ error: "on must be true or false" });
  if (on && confirm !== true) return res.status(400).json({ error: "Opening real money has to be confirmed." });
  const problem = await setSwitch(name, on, req.deviceId);
  if (problem) return res.status(409).json({ error: problem });
  await record(req.deviceId, `real_money:${on ? "open" : "close"}`, name);
  // Every admin hears of it, so a stolen session can't do this quietly.
  await alertAdmins(`${on ? "🔓" : "🔒"} <b>Real-money ${name} was ${on ? "opened" : "closed"} for the whole app</b>\nIf this was not you, close it in the admin area now.`);
  res.json({ ok: true });
}));

adminRouter.post("/jobs/:name", ah(async (req, res) => {
  const { name } = req.params;
  const { action } = req.body ?? {};
  if (!Object.hasOwn(JOBS, name)) return res.status(404).json({ error: "no such job" });
  if (action === "run") {
    await record(req.deviceId, "job:run", name);
    try {
      return res.json({ ok: true, result: await runJob(name, { byHand: true }) });
    } catch (err) {
      return res.status(502).json({ error: `It failed: ${err.message}` });
    }
  }
  if (action !== "pause" && action !== "resume") return res.status(400).json({ error: "action must be run, pause or resume" });
  if (action === "pause" && name === "positions") return res.status(400).json({ error: "Stop losses depend on this job. Use Stop everything instead." });
  await pauseJob(name, action === "pause");
  await record(req.deviceId, `job:${action}`, name);
  res.json({ ok: true });
}));

const USER = {
  block: (id) => setBlocked(id, true),
  unblock: (id) => setBlocked(id, false),
  practice: (id) => editSettings(id, (s) => ({ ...s, trading_mode: "paper" })),
  autopilot_off: (id) => editSettings(id, (s) => ({ ...s, autopilot: false })),
  autopilot_on: (id) => editSettings(id, (s) => ({ ...s, autopilot: true })),
  tester_on: (id) => setTester(id, true),
  tester_off: (id) => setTester(id, false),
};
/** Real money can be allowed for somebody, or switched off. Only they can switch it on. */
adminRouter.post("/users/:id", ah(async (req, res) => {
  const { id } = req.params;
  const { action } = req.body ?? {};
  if (!Object.hasOwn(USER, String(action))) return res.status(400).json({ error: `action must be one of: ${Object.keys(USER).join(", ")}` });
  if (action === "block" && isAdmin(id)) return res.status(400).json({ error: "You can't block yourself." });
  if (!(await findRows("device_settings", { device_id: id }, { limit: 1 })).length) return res.status(404).json({ error: "no such user" });
  const done = await USER[action](id);
  if (action === "tester_on" && done) return res.status(409).json({ error: done });
  await record(req.deviceId, `user:${action}`, id);
  res.json({ ok: true });
}));

/** The wallet that pays new people's first network fee. The admin funds it; it can only send small, fixed amounts. */
adminRouter.get("/fee-wallet", ah(async (_req, res) => res.json({ enabled: walletEnabled(), ...(await feeWalletView()) })));
adminRouter.post("/fee-wallet", ah(async (req, res) => {
  if (!walletEnabled()) return res.status(503).json({ error: "Set up the wallet service first. The steps are in the setup guide." });
  await createFeeWallet();
  await record(req.deviceId, "fee_wallet:create", null);
  res.json({ enabled: true, ...(await feeWalletView()) });
}));
adminRouter.put("/fee-wallet", ah(async (req, res) => {
  const usd = req.body?.daily_usd;
  if (!(typeof usd === "number" && usd >= DAILY.min && usd <= DAILY.max)) return res.status(400).json({ error: `Choose a daily limit from $${DAILY.min} to $${DAILY.max}.` });
  if (!(await setDailyLimit(usd))) return res.status(404).json({ error: "There is no fee wallet yet." });
  await record(req.deviceId, "fee_wallet:limit", null, { usd });
  res.json({ enabled: true, ...(await feeWalletView()) });
}));

adminRouter.put("/strategies/:id", ah(async (req, res) => {
  if (!strategyOf(req.params.id)) return res.status(404).json({ error: "no such strategy" });
  if (typeof req.body?.on !== "boolean") return res.status(400).json({ error: "on must be true or false" });
  await setStrategyForAll(req.params.id, req.body.on);
  await record(req.deviceId, req.body.on ? "strategy:on" : "strategy:off", req.params.id);
  res.json({ ok: true });
}));
