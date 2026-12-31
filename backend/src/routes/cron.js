import { Router } from "express";
import { config } from "../config.js";
import { safeEqual } from "../auth.js";
import { JOBS, runJob } from "../services/jobs.js";

export const cronRouter = Router();

cronRouter.post("/:job", async (req, res) => {
  if (!config.cronSecret || !safeEqual(req.get("Authorization"), `Bearer ${config.cronSecret}`)) {
    return res.status(401).json({ error: "unauthorized" });
  }
  const { job } = req.params;
  if (!Object.hasOwn(JOBS, job)) return res.status(404).json({ error: "no such job" });
  const started = Date.now();
  try {
    const result = await runJob(job);
    res.json({ job, ms: Date.now() - started, ...result });
  } catch (err) {
    console.error(`[cron] ${job} failed:`, err.message);
    res.status(500).json({ job, error: "job failed" });
  }
});
