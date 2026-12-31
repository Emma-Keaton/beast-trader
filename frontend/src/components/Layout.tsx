import { Link, NavLink } from "react-router-dom";
import { ArrowLeftRight, Compass, House, Sparkles, UserRound } from "lucide-react";
import { useAppState } from "../lib/state";
import { cx } from "./ui";

const NAV = [
  { to: "/", label: "Home", icon: House },
  { to: "/discover", label: "Discover", icon: Compass },
  { to: "/ai", label: "AI", icon: Sparkles },
  { to: "/trades", label: "Trades", icon: ArrowLeftRight },
  { to: "/account", label: "Account", icon: UserRound },
];

/** Always on screen, so nobody has to wonder whether real money is involved. */
function ModeChip() {
  const { mode } = useAppState();
  if (!mode) return null;
  const live = mode === "live";
  return (
    <Link to="/account/rules" className={cx("inline-flex min-h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold", live ? "bg-red-600 text-white" : "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-200")}>
      {live ? "Real money" : "Practice money"}
    </Link>
  );
}

const Badge = ({ n }: { n: number }) => (n ? <span className="tnum grid h-5 min-w-5 place-items-center rounded-full bg-amber-500 px-1 text-[11px] font-bold text-slate-950" aria-label={`${n} waiting for you`}>{n}</span> : null);

function Brand({ size }: { size: number }) {
  return (
    <Link to="/" className="flex items-center gap-2.5">
      <img src="/favicon-128.png" alt="" width={size} height={size} className="rounded-lg" />
      <span className="font-display text-base font-bold leading-none md:text-lg">
        Beast<span className="text-brand-500">·</span>Trader
      </span>
    </Link>
  );
}

export function Layout({ children }: { children: React.ReactNode }) {
  const { pending } = useAppState();
  return (
    <div className="min-h-dvh">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-60 flex-col border-r border-slate-200 bg-white px-4 py-6 md:flex dark:border-slate-800 dark:bg-slate-900">
        <Brand size={36} />
        <nav aria-label="Main" className="mt-8 flex flex-col gap-1">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.to === "/"}
              className={({ isActive }) =>
                cx("flex min-h-11 items-center gap-3 rounded-control px-3 text-sm font-medium transition", isActive ? "bg-brand-500/10 text-brand-700 dark:text-brand-300" : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800")
              }
            >
              <n.icon size={18} />
              <span className="flex-1">{n.label}</span>
              {n.to === "/trades" && <Badge n={pending} />}
            </NavLink>
          ))}
        </nav>
        <div className="mt-auto"><ModeChip /></div>
      </aside>

      <header className="sticky top-0 z-40 flex items-center justify-between border-b border-slate-200 bg-white/90 px-4 py-3 backdrop-blur md:hidden dark:border-slate-800 dark:bg-slate-900/90">
        <Brand size={28} />
        <ModeChip />
      </header>

      <main className="mx-auto w-full max-w-shell px-4 pb-28 pt-6 sm:px-6 md:ml-60 md:w-[calc(100%-15rem)] md:pb-10 lg:px-8">{children}</main>

      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-slate-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden dark:border-slate-800 dark:bg-slate-900/95">
        {NAV.map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            end={n.to === "/"}
            className={({ isActive }) => cx("relative flex min-h-14 flex-col items-center justify-center gap-1 text-xs font-medium", isActive ? "text-brand-700 dark:text-brand-300" : "text-slate-500 dark:text-slate-400")}
          >
            <n.icon size={21} />
            {n.label}
            {n.to === "/trades" && <span className="absolute left-1/2 top-1 ml-1.5"><Badge n={pending} /></span>}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
