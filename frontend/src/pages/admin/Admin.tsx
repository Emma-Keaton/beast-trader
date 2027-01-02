import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { api, type AdminAction, type AdminJob, type AdminOverview, type AdminUser, type FeeWallet, type Order, type RealMoneySwitch } from "../../lib/api";
import { fmtSigned, isOpen, tradeStatus } from "../../lib/format";
import { useAppState } from "../../lib/state";
import { CopyAddress } from "../../wallet/funding";
import { PageHead, Switch, Tabs } from "../../components/Section";
import { useToast } from "../../components/Toast";
import { Card, ConfirmModal, Empty, SkeletonRows, cx } from "../../components/ui";

const TABS = [{ to: "/admin", label: "Status" }, { to: "/admin/jobs", label: "Jobs" }, { to: "/admin/users", label: "Users" }, { to: "/admin/fees", label: "Fees" }, { to: "/admin/activity", label: "Activity" }];
const usd = (n: number) => `$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const signed = (n: number) => fmtSigned(n, usd);
const person = (id: string) => (id.startsWith("tg:") ? id.slice(3) : id.slice(0, 12));
const hint = "text-xs text-slate-500 dark:text-slate-400";

function ago(at: string | null | undefined): string {
  if (!at) return "never";
  const min = Math.round((Date.now() - Date.parse(at)) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  return min < 48 * 60 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} days ago`;
}

/** Load something now and every 30 seconds. */
function useLive<T>(fetcher: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => fetcher().then((d) => { setData(d); setError(""); }).catch((e: Error) => setError(e.message)), [fetcher]);
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 30_000);
    return () => clearInterval(t);
  }, [load]);
  return { data, error, load };
}

/** Run one admin action, say how it went, and show the new state. */
function useAct(load: () => Promise<unknown>) {
  const toast = useToast();
  const [busy, setBusy] = useState("");
  const act = async (key: string, fn: () => Promise<unknown>, done: string) => {
    setBusy(key);
    try {
      await fn();
      toast("success", done);
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      await load();
      setBusy("");
    }
  };
  return { busy, act };
}

const Trouble = ({ children }: { children: ReactNode }) => <p role="alert" className="rounded-control bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">{children}</p>;
const Tag = ({ tone, children }: { tone: "good" | "bad" | "warn" | "plain"; children: ReactNode }) => (
  <span className={cx("inline-block shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold", {
    good: "bg-green-600/15 text-green-700 dark:text-green-300", bad: "bg-red-600/15 text-red-700 dark:text-red-300", warn: "bg-amber-500/15 text-amber-800 dark:text-amber-300", plain: "bg-slate-500/15 text-slate-600 dark:text-slate-300",
  }[tone])}>{children}</span>
);
const Row = ({ label, children }: { label: ReactNode; children: ReactNode }) => (
  <div className="flex min-h-12 items-center justify-between gap-3 px-4 py-2 text-sm"><span className="min-w-0">{label}</span><span className="shrink-0 text-right">{children}</span></div>
);
const Heading = ({ children }: { children: ReactNode }) => <h2 className="mb-2 font-display text-lg font-bold">{children}</h2>;
const LIST = "divide-y divide-slate-200 dark:divide-slate-800";

const CHAIN: Record<string, string> = { global: "Everything", cex: "Exchanges", bsc: "BNB Chain" };
const chainName = (id: string) => CHAIN[id] ?? id.charAt(0).toUpperCase() + id.slice(1);

/** The same words users see on the AI page. */
const LEVEL: Record<string, string> = { proven: "Proven", promising: "Promising", learning: "Learning", weak: "Resting", preparing: "Getting ready" };

type Ask = { title: string; body: string; label: string; action: AdminAction; done: string };
const STOP: Ask = { title: "Stop new trades for everyone?", body: "Nobody's account buys anything until you resume. Coins already held are still sold at their stop loss or target.", label: "Stop new trades", action: { action: "stop" }, done: "New trades are stopped" };
const STOP_ALL: Ask = { title: "Stop everything, sales too?", body: "Beast also stops selling. Stop losses no longer protect anyone's real money until you resume. Use this only if the app itself is selling wrongly.", label: "Stop everything", action: { action: "stop_all" }, done: "Everything is stopped" };
const RESUME: Ask = { title: "Let trading continue?", body: "Accounts can buy again within their own limits. This also clears any automatic safety stop.", label: "Resume trading", action: { action: "resume" }, done: "Trading has resumed" };

function Safety({ o, load }: { o: AdminOverview; load: () => Promise<unknown> }) {
  const { busy, act } = useAct(load);
  const [ask, setAsk] = useState<Ask | null>(null);
  const { halted, exitsHalted } = o.safety;
  const tripped = o.safety.stops.filter((s) => s.state === "open");
  return (
    <section>
      <Card className="space-y-4 p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold">{exitsHalted ? "Everything is stopped" : halted ? "New trades are stopped" : "Trading is running"}</h2>
            <p className={hint}>{halted ? `${o.safety.reason}, ${ago(o.safety.at)}` : "Each account trades within its own limits."}</p>
          </div>
          <Tag tone={halted ? "bad" : "good"}>{halted ? "Stopped" : "On"}</Tag>
        </div>
        <div className="flex flex-wrap gap-2">
          {halted ? <button type="button" className="btn-primary" onClick={() => setAsk(RESUME)}>Resume trading</button> : <button type="button" className="btn-primary" onClick={() => setAsk(STOP)}>Stop new trades</button>}
          {!exitsHalted && <button type="button" className="btn-secondary" onClick={() => setAsk(STOP_ALL)}>Stop everything</button>}
        </div>
        {tripped.map((s) => (
          <div key={s.id} className="flex items-center justify-between gap-3 border-t border-slate-200 pt-3 text-sm dark:border-slate-800">
            <span><span className="font-semibold">Safety stop: {chainName(s.id)}</span><span className={cx("block", hint)}>{s.reason}</span></span>
            <button type="button" className="btn-secondary shrink-0" disabled={Boolean(busy)} onClick={() => void act(s.id, () => api.adminSafety({ action: "clear", id: s.id }), "Safety stop cleared")}>Clear</button>
          </div>
        ))}
      </Card>
      <ConfirmModal open={Boolean(ask)} title={ask?.title ?? ""} body={<p>{ask?.body}</p>} confirmLabel={ask?.label ?? ""} cancelLabel="Go back" destructive={ask === STOP_ALL} busy={Boolean(busy)}
        onCancel={() => setAsk(null)} onConfirm={() => ask && void act("safety", () => api.adminSafety(ask.action), ask.done).then(() => setAsk(null))} />
    </section>
  );
}

const OPENING: Record<RealMoneySwitch, { title: string; body: string }> = {
  trading: { title: "Open real-money trading for everyone?", body: "Nobody is moved to real money by this. Each person still has to pass the practice checks, connect an exchange or wallet, and switch it on under Trading rules. From then on Beast places real orders for them, and they can lose money." },
  arbitrage: { title: "Open real-money arbitrage for everyone?", body: "Each person still has to switch it on, and the strategy must be proven first. It has only been tested with simulated exchanges, so try it on your own account with a small amount before telling anyone else." },
};

/** Whether the app may use real money at all. People decide for their own account after that. */
function RealMoney({ o, load }: { o: AdminOverview; load: () => Promise<unknown> }) {
  const { busy, act } = useAct(load);
  const [ask, setAsk] = useState<RealMoneySwitch | null>(null);
  const { trading, arbitrage } = o.real_money;
  const set = (name: RealMoneySwitch, on: boolean) => act(name, () => api.adminRealMoney(name, on), `Real-money ${name} is ${on ? "open" : "closed"} for everyone`);
  const change = (name: RealMoneySwitch) => (on: boolean) => (on ? setAsk(name) : void set(name, false));
  const fixed = "Kept closed by a setting on the server.";
  return (
    <section>
      <Heading>Real money</Heading>
      <Card className={cx("px-4", LIST)}>
        <div className="py-2"><Switch title="Real-money trading" checked={trading.on} disabled={Boolean(busy) || trading.locked} onChange={change("trading")}
          hint={trading.locked ? fixed : trading.on ? `Open. ${o.users.live} ${o.users.live === 1 ? "person uses" : "people use"} real money. Closing it stops new purchases; coins already held are still sold at their stops.` : "Closed. Everyone uses practice money."} /></div>
        <div className="py-2"><Switch title="Real-money arbitrage" checked={arbitrage.on} disabled={Boolean(busy) || arbitrage.locked || !trading.on} onChange={change("arbitrage")}
          hint={arbitrage.locked ? fixed : !trading.on ? "Open real-money trading first." : arbitrage.on ? "Open. Each person switches it on for themselves." : "Closed. Arbitrage uses practice money."} /></div>
      </Card>
      <ConfirmModal open={Boolean(ask)} title={ask ? OPENING[ask].title : ""} body={<p>{ask && OPENING[ask].body}</p>} confirmLabel="Open it" cancelLabel="Keep it closed" destructive busy={Boolean(busy)}
        onCancel={() => setAsk(null)} onConfirm={() => ask && void set(ask, true).then(() => setAsk(null))} />
    </section>
  );
}

function Status() {
  const { data: o, error, load } = useLive(api.adminOverview);
  const { busy, act } = useAct(load);
  if (!o) return error ? <Trouble>{error}</Trouble> : <SkeletonRows n={5} />;
  const failing = o.jobs.filter((j) => j.late || (j.fails ?? 0) > 0);
  const problems = [
    ...o.problems,
    ...(o.database.connected ? [] : [`The database is not answering: ${o.database.detail}`]),
    ...failing.map((j) => `The ${JOB[j.name]?.[0] ?? j.name} job ${j.late ? "has stopped running" : "failed last time"}`),
  ];
  return (
    <div className="space-y-6">
      {error && <Trouble>{error}</Trouble>}
      {problems.length > 0 && <Trouble>{problems.map((p) => <span key={p} className="block">{p}</span>)}</Trouble>}
      <Safety o={o} load={load} />
      <RealMoney o={o} load={load} />

      <section>
        <Heading>Trades</Heading>
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className={cx("text-left", hint)}><th className="px-4 py-3 font-medium">&nbsp;</th><th className="px-2 py-3 text-right font-medium">Practice</th><th className="px-4 py-3 text-right font-medium">Real money</th></tr></thead>
            <tbody className={cx("tnum", LIST)}>
              {([["Open now", (p) => p.open], ["Value open", (p) => usd(p.open_usd)], ["Finished in 24 h", (p) => p.finished_24h], ["Result in 24 h", (p) => signed(p.result_24h)]] as [string, (p: AdminOverview["paper"]) => ReactNode][]).map(([label, of]) => (
                <tr key={label}><th scope="row" className="px-4 py-3 text-left font-normal">{label}</th><td className="px-2 py-3 text-right">{of(o.paper)}</td><td className="px-4 py-3 text-right">{of(o.live)}</td></tr>
              ))}
            </tbody>
          </table>
        </Card>
      </section>

      <section>
        <Heading>Strategies</Heading>
        <Card className={cx("px-4", LIST)}>
          {o.strategies.map((s) => (
            <div key={s.id} className="py-2">
              <Switch title={s.name} hint={`${LEVEL[s.level] ?? s.level}, ${s.open} practice ${s.open === 1 ? "trade" : "trades"} open${s.on ? "" : ". Off for everyone"}`} checked={s.on} disabled={busy === s.id}
                onChange={(on) => void act(s.id, () => api.adminStrategy(s.id, on), on ? `${s.name} is on` : `${s.name} is off for everyone`)} />
            </div>
          ))}
        </Card>
      </section>

      <section>
        <Heading>Setup</Heading>
        <Card className={LIST}>
          <Row label="Users">{o.users.total}{o.users.new_24h ? `, ${o.users.new_24h} new today` : ""}</Row>
          <Row label="Using real money">{o.users.live}</Row>
          <Row label="Testers for real money">{o.users.testers} of {o.users.max_testers}</Row>
          <Row label="Orders go to">{o.network === "mainnet" ? "The real markets" : "A test network"}</Row>
          <Row label="Beast wallets">{o.wallets_enabled ? "Set up" : "Not set up yet"}</Row>
          <Row label="Database"><Tag tone={o.database.connected ? "good" : "bad"}>{o.database.connected ? "Connected" : "Not answering"}</Tag></Row>
        </Card>
      </section>

      <section>
        <Heading>Data sources</Heading>
        <ul className="flex flex-wrap gap-2">
          {o.sources.map((s) => (
            <li key={s.name} className="flex items-center gap-2 rounded-full bg-slate-200/70 px-3 py-1.5 text-xs dark:bg-slate-800">
              <span aria-hidden className={cx("h-2 w-2 rounded-full", s.ok ? "bg-green-500" : "bg-amber-500")} />{s.name}{!s.ok && (s.waiting ? " waiting" : " not answering")}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

const JOB: Record<string, [name: string, does: string]> = {
  positions: ["Sell at stops and targets", "Closes practice and real trades"],
  signals: ["Read tips", "Checks the channels people follow"],
  flow: ["Watch big money", "Large trades and transfers"],
  arbitrage: ["Look for arbitrage", "Compares exchanges and futures fees"],
  poll: ["Check followed coins", "Opinions on each person's coins"],
  dex: ["Scan on-chain coins", "Looks for unusual activity"],
  autoexec: ["Find and place trades", "The AI's own purchases"],
  improve: ["Learn from results", "Rebuilds the strategies"],
  ideas: ["AI model ideas", "Checks the AI models people connected and asks each for new rules once a week"],
  wallets: ["Look after wallets", "Sees money arrive, pays first fees, swaps for fee coins and sends reminders"],
  daily: ["Send daily summaries", "One message to each user"],
};
const often = (min: number) => (min === 1 ? "every minute" : min < 60 ? `every ${min} min` : min < 1440 ? `every ${min / 60} hours` : "once a day");

function jobState(j: AdminJob): [tone: "good" | "bad" | "warn" | "plain", word: string] {
  if (j.paused) return ["warn", "Paused"];
  if (!j.at) return ["plain", "Not run yet"];
  if (j.late) return ["bad", "Not running"];
  return j.ok ? ["good", "Working"] : ["bad", (j.fails ?? 0) > 1 ? `Failed ${j.fails} times` : "Failed"];
}

function Jobs() {
  const { data: o, error, load } = useLive(api.adminOverview);
  const { busy, act } = useAct(load);
  if (!o) return error ? <Trouble>{error}</Trouble> : <SkeletonRows n={6} />;
  return (
    <div className="space-y-4">
      {error && <Trouble>{error}</Trouble>}
      <p className="muted-caption">You get a Telegram message when a job fails three times in a row.</p>
      <Card className={LIST}>
        {o.jobs.map((j) => {
          const [tone, word] = jobState(j);
          const [name, does] = JOB[j.name] ?? [j.name, ""];
          return (
            <div key={j.name} className="space-y-2 px-4 py-4">
              <div className="flex items-start justify-between gap-3 text-sm">
                <span className="min-w-0"><span className="font-semibold">{name}</span><span className={cx("block", hint)}>{does}, {often(j.every_min)}</span></span>
                <Tag tone={tone}>{word}</Tag>
              </div>
              <p className={hint}>Last run {ago(j.at)}{j.at ? `, took ${((j.ms ?? 0) / 1000).toFixed(1)} s` : ""}{j.error ? `. ${j.error}` : ""}</p>
              {j.result && <details><summary className={cx("cursor-pointer py-1", hint)}>What it did</summary><pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-control bg-slate-100 p-3 text-xs dark:bg-slate-950">{JSON.stringify(j.result, null, 2)}</pre></details>}
              <div className="flex gap-2">
                <button type="button" className="btn-secondary !px-4" disabled={Boolean(busy)} onClick={() => void act(j.name, () => api.adminJob(j.name, "run"), `${name}: finished`)}>{busy === j.name ? "Running" : "Run now"}</button>
                {j.name !== "positions" && <button type="button" className="btn-secondary !px-4" disabled={Boolean(busy)} onClick={() => void act(`${j.name}:pause`, () => api.adminJob(j.name, j.paused ? "resume" : "pause"), j.paused ? `${name}: on again` : `${name}: paused`)}>{j.paused ? "Switch on" : "Pause"}</button>}
              </div>
            </div>
          );
        })}
      </Card>
    </div>
  );
}

function Users() {
  const { data, error, load } = useLive(api.adminUsers);
  const { busy, act } = useAct(load);
  const [find, setFind] = useState("");
  const [ask, setAsk] = useState<AdminUser | null>(null);
  const [invite, setInvite] = useState<AdminUser | null>(null);
  if (!data) return error ? <Trouble>{error}</Trouble> : <SkeletonRows n={4} />;
  const rows = data.filter((u) => u.id.includes(find.trim()));
  return (
    <div className="space-y-4">
      {error && <Trouble>{error}</Trouble>}
      <div><label htmlFor="find-user" className="field-label">Find by Telegram id</label><input id="find-user" className="input" inputMode="numeric" value={find} onChange={(e) => setFind(e.target.value)} /></div>
      {rows.length === 0 ? <Empty title="Nobody here" hint={find ? "No user has that id." : "People appear after they press Start in the bot."} /> : (
        <Card className={LIST}>
          {rows.slice(0, 100).map((u) => {
            const on = (action: string, done: string) => () => void act(u.id, () => api.adminUser(u.id, action), done);
            const has = [...u.exchanges, ...(u.wallet ? ["Beast wallet"] : [])];
            return (
              <div key={u.id} className="space-y-2 px-4 py-4 text-sm">
                <div className="flex items-start justify-between gap-3">
                  <span className="min-w-0"><span className="tnum font-mono font-semibold">{person(u.id)}</span><span className={cx("block", hint)}>Joined {new Date(u.joined).toLocaleDateString()}{has.length ? `. Connected: ${has.join(", ")}` : ""}</span></span>
                  <Tag tone={u.blocked ? "bad" : u.mode === "live" ? "warn" : "plain"}>{u.blocked ? "Blocked" : u.mode === "live" ? "Real money" : "Practice"}</Tag>
                </div>
                <p className={hint}>Open: {u.open_paper} practice, {u.open_live} real. Autopilot {u.autopilot ? "on" : "off"}. {u.admin ? "Admin, may use real money." : u.tester ? "Tester, may use real money." : "Practice money only."}</p>
                <div className="flex flex-wrap gap-2">
                  {!u.admin && (u.tester ? <button type="button" className="btn-secondary !px-4" disabled={Boolean(busy)} onClick={on("tester_off", "Removed from testers. Nothing new is bought with their real money")}>Remove from testers</button>
                    : <button type="button" className="btn-primary !px-4" disabled={Boolean(busy)} onClick={() => setInvite(u)}>Allow real money</button>)}
                  <button type="button" className="btn-secondary !px-4" disabled={Boolean(busy)} onClick={u.autopilot ? on("autopilot_off", "Autopilot is off") : on("autopilot_on", "Autopilot is on")}>{u.autopilot ? "Autopilot off" : "Autopilot on"}</button>
                  {u.mode === "live" && <button type="button" className="btn-secondary !px-4" disabled={Boolean(busy)} onClick={on("practice", "Moved to practice")}>Move to practice</button>}
                  {u.blocked ? <button type="button" className="btn-secondary !px-4" disabled={Boolean(busy)} onClick={on("unblock", "Unblocked")}>Unblock</button> : <button type="button" className="btn-secondary !px-4" disabled={Boolean(busy)} onClick={() => setAsk(u)}>Block</button>}
                </div>
              </div>
            );
          })}
        </Card>
      )}
      <ConfirmModal open={Boolean(invite)} title={`Allow real money for ${invite ? person(invite.id) : ""}?`} confirmLabel="Allow real money" cancelLabel="Go back" busy={Boolean(busy)}
        body={<p>They can create a Beast wallet, add money and trade with it, once real-money trading is open and they pass the practice checks. They can lose money. Only allow people you know and have told this.</p>}
        onCancel={() => setInvite(null)} onConfirm={() => invite && void act(invite.id, () => api.adminUser(invite.id, "tester_on"), "Added to testers").then(() => setInvite(null))} />
      <ConfirmModal open={Boolean(ask)} title={`Block ${ask ? person(ask.id) : ""}?`} confirmLabel="Block" cancelLabel="Go back" destructive busy={Boolean(busy)}
        body={<p>They can't open the app or use the bot, and Beast makes no new trades for them. Trades they already have still close at their stop loss or target.</p>}
        onCancel={() => setAsk(null)} onConfirm={() => ask && void act(ask.id, () => api.adminUser(ask.id, "block"), "Blocked").then(() => setAsk(null))} />
    </div>
  );
}

const PAID: Record<string, [tone: "good" | "bad" | "warn" | "plain", word: string]> = { paid: ["good", "Paid"], sent: ["warn", "On its way"], unknown: ["warn", "Not confirmed"], failed: ["bad", "Failed"] };
const coin = (n: number, symbol: string) => `${Number(n.toPrecision(3))} ${symbol}`;

/** The app's own wallet, which pays new people's first network fee and nothing else. */
function Fees() {
  const { data: w, error, load } = useLive(api.adminFeeWallet);
  const { busy, act } = useAct(load);
  const [limit, setLimit] = useState("");
  if (!w) return error ? <Trouble>{error}</Trouble> : <SkeletonRows n={4} />;
  const intro = <p className="muted-caption">This wallet pays the first network fee for new people, once per person and network, after their money has arrived. After that Beast swaps a little of their own money for fees.</p>;
  if (!w.created) {
    return (
      <div className="space-y-4">
        {error && <Trouble>{error}</Trouble>}
        {intro}
        {w.enabled ? <button type="button" className="btn-primary" disabled={Boolean(busy)} onClick={() => void act("create", api.adminCreateFeeWallet, "The fee wallet is ready. Add a little money to it")}>{busy ? "Creating" : "Create the fee wallet"}</button>
          : <Empty title="Beast wallets come first" hint="Finish the wallet setup in the deploy guide. Then you can create the fee wallet here." />}
      </div>
    );
  }
  const daily = w as Required<FeeWallet>;
  const n = Number(limit);
  return (
    <div className="space-y-6">
      {error && <Trouble>{error}</Trouble>}
      {intro}
      <section>
        <Heading>What is in it</Heading>
        <Card className={LIST}>
          {daily.chains.map((c) => (
            <Row key={c.chain} label={<><span className="font-semibold">{c.label}</span><span className={cx("block", hint)}>{c.native === null ? "Could not be read" : `${coin(c.native, c.symbol)}${c.usd === null ? "" : `, ${usd(c.usd)}`}`}</span></>}>
              {c.fees_left === null ? <Tag tone="plain">Not known</Tag> : <Tag tone={c.fees_left >= 20 ? "good" : c.fees_left > 0 ? "warn" : "plain"}>{c.fees_left > 0 ? `Enough for ${c.fees_left}` : "Empty"}</Tag>}
            </Row>
          ))}
        </Card>
        <p className={cx("mt-2", hint)}>You get a Telegram message when a network you funded has about 20 first fees left. On an empty network, people are asked to bring their own fee coin.</p>
      </section>
      <section className="space-y-4">
        <Heading>Add money to it</Heading>
        <p className="text-sm">Start with Solana (SOL), Base (ETH) and BNB Chain (BNB). About $10 on each is plenty. Send only the network's own coin, and only on that network.</p>
        <div><p className="field-label">Solana</p><CopyAddress address={daily.solana} /></div>
        <div><p className="field-label">All other networks</p><CopyAddress address={daily.evm} /></div>
      </section>
      <section>
        <Heading>Limits</Heading>
        <Card className={LIST}>
          <Row label="Paid today">{usd(daily.today_usd)} of {usd(daily.daily_usd)}</Row>
          <Row label="Paid this month">{usd(daily.month_usd)} of {usd(daily.month_cap_usd)}</Row>
          <form className="flex items-end gap-2 px-4 py-3" onSubmit={(e) => { e.preventDefault(); void act("limit", () => api.adminFeeLimit(n), "Daily limit saved").then(() => setLimit("")); }}>
            <div className="min-w-0 flex-1"><label htmlFor="fee-limit" className="field-label">Most to pay in a day, in US dollars</label><input id="fee-limit" className="input tnum" inputMode="decimal" autoComplete="off" placeholder={String(daily.daily_usd)} value={limit} onChange={(e) => setLimit(e.target.value.replace(/[^\d.]/g, ""))} /></div>
            <button type="submit" className="btn-secondary" disabled={Boolean(busy) || limit === "" || n < daily.daily.min || n > daily.daily.max}>Save</button>
          </form>
        </Card>
        <p className={cx("mt-2", hint)}>From ${daily.daily.min} to ${daily.daily.max} a day.</p>
      </section>
      <section>
        <Heading>Recent payments</Heading>
        {daily.payments.length === 0 ? <Empty title="None yet" hint="Each first fee it pays shows here." /> : (
          <Card className={LIST}>
            {daily.payments.map((p) => (
              <Row key={`${p.user}:${p.chain}`} label={<><span className="tnum font-mono">{person(p.user)}</span><span className={cx("block", hint)}>{coin(p.native, p.symbol)} on {chainName(p.chain)}, {usd(p.usd)}, {ago(p.at)}</span></>}><Tag tone={PAID[p.status]?.[0] ?? "plain"}>{PAID[p.status]?.[1] ?? p.status}</Tag></Row>
            ))}
          </Card>
        )}
      </section>
    </div>
  );
}

const VIEWS = [["trades", "Trades"], ["decisions", "AI decisions"], ["log", "Your actions"]] as const;
const WORD: Record<string, string> = {
  "safety:stop": "Stopped new trades", "safety:stop_all": "Stopped everything", "safety:resume": "Resumed trading", "safety:clear": "Cleared a safety stop", "job:run": "Ran a job", "job:pause": "Paused a job", "job:resume": "Switched a job on",
  "user:tester_on": "Allowed real money", "user:tester_off": "Removed from testers", "fee_wallet:create": "Created the fee wallet", "fee_wallet:limit": "Changed the daily fee limit",
  "user:block": "Blocked", "user:unblock": "Unblocked", "user:practice": "Moved to practice", "user:autopilot_off": "Autopilot off", "user:autopilot_on": "Autopilot on", "strategy:on": "Strategy on", "strategy:off": "Strategy off",
};
const Line = ({ title, sub, right }: { title: ReactNode; sub: ReactNode; right?: ReactNode }) => (
  <div className="flex items-start justify-between gap-3 px-4 py-3 text-sm"><span className="min-w-0 break-words"><span className="font-semibold">{title}</span><span className={cx("block", hint)}>{sub}</span></span>{right && <span className="tnum shrink-0 text-right">{right}</span>}</div>
);
const List = ({ rows, none }: { rows: ReactNode[]; none: string }) => (rows.length ? <Card className={LIST}>{rows}</Card> : <Empty title={none} />);

const tradeLine = (o: Order & { device_id: string }) => (
  <Line key={o.id} title={`${o.side === "SELL" ? "Sell" : "Buy"} ${o.symbol} for ${usd(Number(o.notional_usd))}`} sub={`${person(o.device_id)}, ${o.mode === "live" ? "real money" : "practice"}, ${ago(o.created_at)}${o.note ? `. ${o.note}` : ""}`}
    right={o.status === "settled" ? signed(Number(o.pnl_usd) || 0) : isOpen(o) ? "Open" : tradeStatus(o.status)} />
);

function Trades() {
  const { data, error } = useLive(api.adminTrades);
  return data ? <List none="No trades yet" rows={data.map(tradeLine)} /> : error ? <Trouble>{error}</Trouble> : <SkeletonRows n={4} />;
}
function Decisions() {
  const { data, error } = useLive(api.adminDecisions);
  if (!data) return error ? <Trouble>{error}</Trouble> : <SkeletonRows n={4} />;
  return <List none="The AI has not decided anything yet" rows={data.map((d) => <Line key={d.id} title={`${d.symbol}: ${d.action}`} sub={`${person(d.user)}, ${ago(d.at)}${d.reasons.length ? `. ${d.reasons.join("; ")}` : ""}`} right={d.usd ? usd(d.usd) : undefined} />)} />;
}
function Log() {
  const { data, error } = useLive(api.adminLog);
  if (!data) return error ? <Trouble>{error}</Trouble> : <SkeletonRows n={4} />;
  return <List none="You have not changed anything yet" rows={data.map((r) => <Line key={r.id} title={WORD[r.action] ?? r.action} sub={`${r.target ? `${JOB[r.target]?.[0] ?? person(r.target)}, ` : ""}${new Date(r.created_at).toLocaleString()}`} />)} />;
}

function Activity() {
  const [view, setView] = useState<(typeof VIEWS)[number][0]>("trades");
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {VIEWS.map(([id, label]) => <button key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)} className={cx("min-h-10 rounded-full px-4 text-sm font-medium", view === id ? "bg-brand-600 text-white" : "bg-slate-200/70 text-slate-600 dark:bg-slate-800 dark:text-slate-300")}>{label}</button>)}
      </div>
      {view === "trades" ? <Trades /> : view === "decisions" ? <Decisions /> : <Log />}
    </div>
  );
}

/** The server decides who may use this. Hiding the page here is only tidiness. */
export default function Admin() {
  const { mode, admin } = useAppState();
  if (!mode) return <SkeletonRows n={4} />;
  if (!admin) return <Navigate to="/" replace />;
  return (
    <div className="animate-fade-up max-w-3xl space-y-5">
      <PageHead back={{ to: "/account", label: "Account" }} title="Admin" />
      <Tabs label="Admin" tabs={TABS} />
      <Routes>
        <Route index element={<Status />} />
        <Route path="jobs" element={<Jobs />} />
        <Route path="users" element={<Users />} />
        <Route path="fees" element={<Fees />} />
        <Route path="activity" element={<Activity />} />
        <Route path="*" element={<Navigate to="/admin" replace />} />
      </Routes>
    </div>
  );
}
