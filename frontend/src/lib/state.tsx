import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, type Progress, type WalletView } from "./api";

/** What every page needs to know: practice or real money, what is waiting, and which introductions are done. */
type AppState = {
  mode: "paper" | "live" | null;
  authority: "auto" | "approve";
  /** Only decides whether the admin page is offered. The server checks every request. */
  admin: boolean;
  /** Trades waiting for a yes or no. */
  pending: number;
  wallet: WalletView | null;
  /** Null until the server has answered, so nobody sees an introduction twice. */
  progress: Progress | null;
  refresh: () => Promise<void>;
  finish: (part: keyof Progress, done?: boolean) => void;
  touring: boolean;
  setTouring: (on: boolean) => void;
};

const Ctx = createContext<AppState | null>(null);

export function AppStateProvider({ children }: { children: ReactNode }) {
  const [caps, setCaps] = useState<{ mode: "paper" | "live"; authority: "auto" | "approve"; admin: boolean } | null>(null);
  const [pending, setPending] = useState(0);
  const [wallet, setWallet] = useState<WalletView | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [touring, setTouring] = useState(false);

  const refresh = useCallback(async () => {
    await Promise.all([
      api.capabilities().then((c) => setCaps({ mode: c.trading_mode, authority: c.trade_authority, admin: c.admin === true })).catch(() => {}),
      api.proposals().then((r) => setPending(r.proposals?.length ?? 0)).catch(() => {}),
      api.wallet().then(setWallet).catch(() => {}),
    ]);
  }, []);

  useEffect(() => {
    void refresh();
    api.progress().then(setProgress).catch(() => {});
    const t = setInterval(() => void refresh(), 60_000);
    return () => clearInterval(t);
  }, [refresh]);

  const finish = useCallback((part: keyof Progress, done = true) => {
    setProgress((p) => (p ? { ...p, [part]: done } : p));
    // If this cannot be saved it is simply offered again next time.
    api.saveProgress({ [part]: done }).catch(() => {});
  }, []);

  const value = useMemo<AppState>(
    () => ({ mode: caps?.mode ?? null, authority: caps?.authority ?? "approve", admin: caps?.admin ?? false, pending, wallet, progress, refresh, finish, touring, setTouring }),
    [caps, pending, wallet, progress, refresh, finish, touring],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAppState(): AppState {
  const c = useContext(Ctx);
  if (!c) throw new Error("useAppState must be used inside <AppStateProvider>");
  return c;
}
