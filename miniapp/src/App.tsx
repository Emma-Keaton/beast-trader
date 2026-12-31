import { useEffect, useState } from "react";
import { Routes, Route, useLocation, useNavigate } from "react-router-dom";
import { useAppStore } from "./lib/store";
import { useTelegram } from "./hooks/useTelegram";
import { api } from "./lib/api";
import { Navbar } from "./components/Navbar";
import { WalletSelector } from "./components/WalletSelector";
import { Dashboard } from "./pages/Dashboard";
import { WalletPage } from "./pages/WalletPage";
import { ScanPage } from "./pages/ScanPage";
import { AnalyzePage } from "./pages/AnalyzePage";
import { SettingsPage } from "./pages/SettingsPage";
import { ModePage } from "./pages/ModePage";
import { APIKeysPage } from "./pages/APIKeysPage";
import { Loader2, AlertCircle } from "lucide-react";

export function App() {
  const { twa, user, initData, isTelegram } = useTelegram();
  const { user: storeUser, setUser, setError, setLoading, wallets, setWallets } = useAppStore();
  const navigate = useNavigate();
  const location = useLocation();

  const [initialized, setInitialized] = useState(false);

  useEffect(() => {
    let mounted = true;
    async function init() {
      if (!isTelegram) {
        setInitialized(true);
        return;
      }
      const chatId = user?.id?.toString() ?? "";
      if (!chatId) {
        setInitialized(true);
        return;
      }
      try {
        setLoading(true);
        const me = await api.me(chatId);
        if (mounted && me.user) {
          setUser(me.user);
          setWallets(me.wallets || []);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load profile");
      } finally {
        if (mounted) setLoading(false);
        setInitialized(true);
      }
    }
    init();
    return () => { mounted = false; };
  }, [isTelegram, user, setUser, setWallets, setLoading, setError]);

  if (!initialized) {
    return (
      <div className="flex h-screen flex-col items-center justify-center bg-abyss text-ink">
        <Loader2 className="w-8 h-8 animate-spin text-teal mb-3" />
        <p className="text-sm text-fog">Connecting to Telegram…</p>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col bg-abyss text-ink overflow-hidden">
      <Navbar />
      <main className="flex-1 overflow-y-auto p-4">
        <Routes location={location}>
          <Route path="/" element={<Dashboard />} />
          <Route path="/wallet" element={<WalletPage />} />
          <Route path="/scan" element={<ScanPage />} />
          <Route path="/analyze" element={<AnalyzePage />} />
          <Route path="/mode" element={<ModePage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/apikeys" element={<APIKeysPage />} />
        </Routes>
      </main>
    </div>
  );
}

export default App;
