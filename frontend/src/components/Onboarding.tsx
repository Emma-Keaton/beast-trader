import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Check, ChevronRight, X } from "lucide-react";
import { api } from "../lib/api";
import { FEATURES } from "../lib/features";
import { useAppState } from "../lib/state";
import { FeatureText } from "./Section";
import { Help } from "./Guide";
import { Modal } from "./Modal";
import { Card, cx } from "./ui";

/** Shown once, on the first visit. Whether it was seen is kept on the server, so it follows the person. */
export function Welcome() {
  const { progress, finish, setTouring } = useAppState();
  if (!progress || progress.welcome) return null;
  const close = (tour: boolean) => {
    finish("welcome");
    if (tour) setTouring(true);
  };
  return (
    <Modal
      title="Welcome to Beast Trader"
      onClose={() => close(false)}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={() => close(false)}>Skip for now</button>
          <button type="button" className="btn-primary" onClick={() => close(true)}>Show me around</button>
        </>
      }
    >
      <p>Beast is an AI that looks for good moments to buy coins, and sells them again for you.</p>
      <p><strong className="text-slate-900 dark:text-slate-100">You are using practice money.</strong> The prices are real, the money is not. You can watch how Beast does for as long as you like.</p>
      <p>Real money stays locked until your practice trades have made a profit. Even then it is your choice, and you could still lose money.</p>
      <p>The tour takes about three minutes and shows you every part of the app.</p>
    </Modal>
  );
}

/**
 * A walk through every page. The real page is open behind the card, so people
 * see the thing being described.
 */
export function Tour() {
  const { touring, setTouring, finish } = useAppState();
  const [step, setStep] = useState(0);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const box = useRef<HTMLElement>(null);
  const f = FEATURES[step];

  useEffect(() => {
    if (touring) setStep(0);
  }, [touring]);
  useEffect(() => {
    if (!touring) return;
    navigate(f.path);
    window.scrollTo({ top: 0 });
    box.current?.focus();
  }, [touring, f.path, navigate]);

  if (!touring) return null;
  const last = step === FEATURES.length - 1;
  const end = (done: boolean) => {
    if (done) {
      finish("tour");
      navigate("/");
    }
    setTouring(false);
  };
  return (
    <section
      ref={box}
      tabIndex={-1}
      aria-label={`Tour, step ${step + 1} of ${FEATURES.length}: ${f.title}`}
      onKeyDown={(e) => e.key === "Escape" && end(false)}
      className="fixed inset-x-2 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-50 mx-auto flex max-h-[62dvh] max-w-lg flex-col rounded-2xl border border-brand-500/60 bg-white shadow-2xl outline-none md:bottom-6 md:left-auto md:right-6 md:mx-0 md:w-96 dark:bg-slate-900"
    >
      <div className="flex items-start justify-between gap-3 px-5 pt-4">
        <div>
          <p className="tnum text-xs text-slate-500 dark:text-slate-400">{step + 1} of {FEATURES.length}</p>
          <h2 className="font-display text-lg font-bold">{f.title}</h2>
        </div>
        <button type="button" aria-label="Leave the tour" onClick={() => end(false)} className="-mr-2 grid h-10 w-10 shrink-0 place-items-center rounded-full text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"><X size={18} /></button>
      </div>
      <div className="overflow-y-auto px-5 py-3 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
        <FeatureText id={f.id} />
        {pathname !== f.path && <button type="button" className="mt-3 text-sm font-semibold text-brand-700 underline dark:text-brand-300" onClick={() => navigate(f.path)}>Go back to this page</button>}
      </div>
      <div className="px-5 pb-4 pt-2">
        <div className="mb-3 h-1 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"><div className="h-full bg-brand-500 transition-all" style={{ width: `${((step + 1) / FEATURES.length) * 100}%` }} /></div>
        <div className="flex justify-between gap-2">
          <button type="button" className="btn-secondary" disabled={!step} onClick={() => setStep(step - 1)}>Back</button>
          <button type="button" className="btn-primary" onClick={() => (last ? end(true) : setStep(step + 1))}>{last ? "Finish" : "Next"}</button>
        </div>
      </div>
    </section>
  );
}

/** Home page: offered until the tour has been finished once. */
export function TourCard() {
  const { progress, touring, setTouring } = useAppState();
  if (!progress?.welcome || progress.tour || touring) return null;
  return (
    <Card className="flex flex-wrap items-center justify-between gap-3 p-5">
      <div>
        <h2 className="font-display font-bold">New here?</h2>
        <p className="muted-caption">A three-minute tour shows you every part of the app.</p>
      </div>
      <button type="button" className="btn-primary" onClick={() => setTouring(true)}>Start the tour</button>
    </Card>
  );
}

/** Home page: the way from practice to real money. */
export function SetupChecklist({ proven }: { proven: boolean }) {
  const { progress, finish, wallet, mode } = useAppState();
  const [exchange, setExchange] = useState(false);
  const [limits, setLimits] = useState(false);
  const show = Boolean(progress?.welcome && !progress.setup);

  useEffect(() => {
    if (!show) return;
    api.settings().then((s) => setExchange(Object.values(s.exchanges ?? {}).some((x) => x.hasKey))).catch(() => {});
    api.currentRisk().then((r) => setLimits(Boolean(r.chosen))).catch(() => {});
  }, [show]);

  if (!show || mode === null) return null;
  const steps = [
    { label: "Let the AI practise until it makes a profit", done: proven, to: "/ai" },
    { label: "Choose how much risk to take", done: limits, to: "/account/rules" },
    { label: "Create your Beast wallet and add money", done: Boolean(wallet?.connected) || exchange, to: "/account/wallet" },
    { label: "Switch to real money", done: mode === "live", to: "/account/rules" },
  ];
  if (steps.every((s) => s.done)) return null;
  const next = steps.findIndex((s) => !s.done);

  return (
    <Card className="p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-display font-bold">Before you use real money</h2>
          <p className="muted-caption">There is no rush. Practice keeps running on its own.</p>
        </div>
        <Help topic="live" />
      </div>
      <ol className="mt-3 divide-y divide-slate-200 dark:divide-slate-800">
        {steps.map((s, i) => (
          <li key={s.label}>
            <Link to={s.to} className="flex min-h-12 items-center gap-3 py-2 text-sm">
              <span className={cx("grid h-6 w-6 shrink-0 place-items-center rounded-full border text-xs font-bold", s.done ? "border-transparent bg-brand-600 text-white" : i === next ? "border-brand-500 text-brand-700 dark:text-brand-300" : "border-slate-300 text-slate-500 dark:border-slate-600 dark:text-slate-400")}>
                {s.done ? <Check size={14} aria-label="Done" /> : i + 1}
              </span>
              <span className={cx("flex-1", i === next ? "font-semibold" : "text-slate-500 dark:text-slate-400")}>{s.label}</span>
              {!s.done && <ChevronRight size={16} className="text-slate-400" />}
            </Link>
          </li>
        ))}
      </ol>
      <button type="button" className="mt-1 min-h-10 text-xs text-slate-500 underline dark:text-slate-400" onClick={() => finish("setup")}>Hide this</button>
    </Card>
  );
}
