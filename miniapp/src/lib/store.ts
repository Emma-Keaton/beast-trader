import { create } from "zustand";
import { persist } from "zustand/middleware";

export interface User {
  chat_id: string;
  trading_mode: string;
  username?: string | null;
  first_name?: string | null;
  last_name?: string | null;
}

export interface Wallet {
  chain: string;
  label: string | null;
  wallet_type: "cex" | "dex";
  address: string;
  has_api_key: number;
  created_at: string;
}

export interface WatchlistItem {
  symbol: string;
  name: string | null;
  chain: string;
  source: string;
  address: string | null;
  created_at: string;
}

interface AppState {
  user: User | null;
  wallets: Wallet[];
  watchlist: WatchlistItem[];
  settings: Record<string, unknown>;
  isLoading: boolean;
  error: string | null;
  setUser: (user: User | null) => void;
  setWallets: (wallets: Wallet[]) => void;
  setWatchlist: (items: WatchlistItem[]) => void;
  setSettings: (settings: Record<string, unknown>) => void;
  setMode: (mode: "paper" | "live") => void;
  setLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;
  addWallet: (wallet: Wallet) => void;
  removeWallet: (address: string) => void;
}

export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      user: null,
      wallets: [],
      watchlist: [],
      settings: {},
      isLoading: false,
      error: null,
      setUser: (user) => set({ user }),
      setWallets: (wallets) => set({ wallets }),
      setWatchlist: (items) => set({ watchlist: items }),
      setSettings: (settings) => set({ settings }),
      setMode: (mode) =>
        set((state) => ({
          user: state.user ? { ...state.user, trading_mode: mode } : null,
        })),
      setLoading: (isLoading) => set({ isLoading }),
      setError: (error) => set({ error }),
      addWallet: (wallet) =>
        set((state) => ({
          wallets: [...state.wallets.filter((w) => w.address !== wallet.address), wallet],
        })),
      removeWallet: (address) =>
        set((state) => ({
          wallets: state.wallets.filter((w) => w.address !== address),
        })),
    }),
    {
      name: "beast-trader-storage",
      partialize: (state) => ({ user: state.user, wallets: state.wallets, settings: state.settings }),
    }
  )
);
