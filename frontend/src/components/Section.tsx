import { useState, type ReactNode } from "react";
import { Link, NavLink } from "react-router-dom";
import { ArrowLeft, CircleHelp } from "lucide-react";
import { feature, type FeatureId } from "../lib/features";
import { Modal } from "./Modal";
import { cx } from "./ui";

export type Tab = { to: string; label: string; badge?: number };

/** The pages inside one section of the app. */
export function Tabs({ tabs, label }: { tabs: Tab[]; label: string }) {
  return (
    <nav aria-label={label} className="grid auto-cols-fr grid-flow-col gap-1 rounded-full bg-slate-200/70 p-1 dark:bg-slate-900">
      {tabs.map((t) => (
        <NavLink
          key={t.to}
          to={t.to}
          end
          className={({ isActive }) =>
            cx(
              "flex min-h-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-2 text-sm font-semibold transition",
              isActive ? "bg-white text-slate-900 shadow-card dark:bg-slate-700 dark:text-white" : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200",
            )
          }
        >
          {t.label}
          {Boolean(t.badge) && <span className="tnum grid h-5 min-w-5 place-items-center rounded-full bg-amber-500 px-1 text-[11px] font-bold text-slate-950">{t.badge}</span>}
        </NavLink>
      ))}
    </nav>
  );
}

export function FeatureText({ id }: { id: FeatureId }) {
  const f = feature(id);
  return (
    <dl className="space-y-3">
      {([["What it is", f.what], ["How it works", f.how], ["How to use it", f.use]] as const).map(([k, v]) => (
        <div key={k}>
          <dt className="text-sm font-semibold text-slate-900 dark:text-slate-100">{k}</dt>
          <dd className="mt-0.5">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The question mark beside a page title. */
export function ExplainPage({ id }: { id: FeatureId }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" aria-label={`What is ${feature(id).title}?`} onClick={() => setOpen(true)} className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-brand-600 hover:bg-brand-500/10 dark:text-brand-300">
        <CircleHelp size={20} />
      </button>
      {open && (
        <Modal title={feature(id).title} onClose={() => setOpen(false)} footer={<button type="button" className="btn-primary" onClick={() => setOpen(false)}>Got it</button>}>
          <FeatureText id={id} />
        </Modal>
      )}
    </>
  );
}

export function PageHead({ id, title, intro, back, action }: { id?: FeatureId; title: string; intro?: ReactNode; back?: { to: string; label: string }; action?: ReactNode }) {
  return (
    <header>
      {back && (
        <Link to={back.to} className="mb-1 inline-flex min-h-10 items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100">
          <ArrowLeft size={16} /> {back.label}
        </Link>
      )}
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-1">
          <h1 className="page-title">{title}</h1>
          {id && <ExplainPage id={id} />}
        </div>
        {action}
      </div>
      {intro && <p className="muted-caption mt-1 max-w-prose">{intro}</p>}
    </header>
  );
}

/** A labelled switch. The whole row can be tapped. */
export function Switch({ checked, onChange, disabled, title, hint }: { checked: boolean; onChange: (on: boolean) => void; disabled?: boolean; title: ReactNode; hint?: ReactNode }) {
  return (
    <label className="flex min-h-12 cursor-pointer items-center justify-between gap-4">
      <span className="min-w-0 text-sm">
        <span className="font-semibold">{title}</span>
        {hint && <span className="mt-0.5 block text-xs text-slate-500 dark:text-slate-400">{hint}</span>}
      </span>
      <span className="relative inline-flex shrink-0">
        <input type="checkbox" role="switch" className="peer sr-only" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
        <span className="h-7 w-12 rounded-full bg-slate-300 transition peer-checked:bg-brand-600 peer-focus-visible:ring-2 peer-focus-visible:ring-brand-400 peer-focus-visible:ring-offset-2 peer-disabled:opacity-50 dark:bg-slate-700 dark:ring-offset-slate-900" />
        <span className="pointer-events-none absolute left-1 top-1 h-5 w-5 rounded-full bg-white shadow transition peer-checked:translate-x-5" />
      </span>
    </label>
  );
}

/** Pick one of a few options, with what each one means. */
export function Choice<T extends string>({ legend, value, options, onChange, disabled }: { legend: string; value: T; options: { value: T; title: string; hint: string }[]; onChange: (v: T) => void; disabled?: boolean }) {
  return (
    <fieldset disabled={disabled}>
      <legend className="mb-2 font-display font-bold">{legend}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {options.map((o) => (
          <label key={o.value} className={cx("flex cursor-pointer items-start gap-3 rounded-control border p-3 text-sm focus-within:ring-2 focus-within:ring-brand-500", value === o.value ? "border-brand-500 bg-brand-500/10" : "border-slate-200 dark:border-slate-700")}>
            <input type="radio" name={legend} className="mt-1 accent-teal-600" checked={value === o.value} onChange={() => onChange(o.value)} />
            <span>
              <span className="font-semibold">{o.title}</span>
              <span className="mt-0.5 block text-xs text-slate-500 dark:text-slate-400">{o.hint}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
