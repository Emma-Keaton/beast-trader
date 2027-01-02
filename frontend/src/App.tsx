import { Suspense, lazy, useEffect } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { Tour, Welcome } from "./components/Onboarding";
import { TelegramGate } from "./components/TelegramGate";
import { Layout } from "./components/Layout";
import { ToastProvider } from "./components/Toast";
import { LogoSync, SkeletonRows } from "./components/ui";
import { AppStateProvider } from "./lib/state";
import { useTelegramFrame } from "./lib/telegram";
import Home from "./pages/Home";
import Markets from "./pages/Markets";
import Following, { DiscoverLayout } from "./pages/Following";
import Moves from "./pages/Moves";
import Strategies, { AiLayout } from "./pages/Strategies";
import Tips from "./pages/Tips";
import ProposalsPage from "./pages/Proposals";
import { FinishedTrades, OpenTrades, TradesLayout } from "./pages/Trades";
import Account from "./pages/account/Account";
import AppSettings from "./pages/account/AppSettings";
import Arbitrage from "./pages/account/Arbitrage";
import AiModel from "./pages/account/AiModel";
import Exchanges from "./pages/account/Exchanges";
import HelpPage from "./pages/account/HelpPage";
import Rules from "./pages/account/Rules";
import WalletPage from "./pages/Wallet";

/** Loaded only when opened, since almost nobody can. */
const Admin = lazy(() => import("./pages/admin/Admin"));

/** Where pages used to live. Old links in bot messages still open the right one. */
const MOVED = {
  "/markets": "/discover",
  "/watchlist": "/discover/following",
  "/signals": "/trades/open",
  "/radar": "/ai/tips",
  "/proposals": "/trades",
  "/wallet": "/account/wallet",
  "/settings": "/account",
};

export default function App() {
  useTelegramFrame();
  const { pathname } = useLocation();
  useEffect(() => {
    // Braces matter: newer browsers return a promise here, which React would try to run as clean-up.
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [pathname]);

  return (
    <TelegramGate>
    <ToastProvider>
      <AppStateProvider>
        <LogoSync />
        <Welcome />
        <Layout>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/discover" element={<DiscoverLayout />}>
              <Route index element={<Markets />} />
              <Route path="following" element={<Following />} />
              <Route path="moves" element={<Moves />} />
            </Route>
            <Route path="/ai" element={<AiLayout />}>
              <Route index element={<Strategies />} />
              <Route path="tips" element={<Tips />} />
            </Route>
            <Route path="/trades" element={<TradesLayout />}>
              <Route index element={<ProposalsPage />} />
              <Route path="open" element={<OpenTrades />} />
              <Route path="finished" element={<FinishedTrades />} />
            </Route>
            <Route path="/account" element={<Account />} />
            <Route path="/account/wallet" element={<WalletPage />} />
            <Route path="/account/exchanges" element={<Exchanges />} />
            <Route path="/account/arbitrage" element={<Arbitrage />} />
            <Route path="/account/ai" element={<AiModel />} />
            <Route path="/account/rules" element={<Rules />} />
            <Route path="/account/app" element={<AppSettings />} />
            <Route path="/account/help" element={<HelpPage />} />
            <Route path="/admin/*" element={<Suspense fallback={<SkeletonRows n={4} />}><Admin /></Suspense>} />
            {Object.entries(MOVED).map(([from, to]) => <Route key={from} path={from} element={<Navigate to={to} replace />} />)}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Layout>
        <Tour />
      </AppStateProvider>
    </ToastProvider>
    </TelegramGate>
  );
}
