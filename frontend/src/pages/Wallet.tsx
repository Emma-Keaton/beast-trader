import { Component, Suspense, lazy, useCallback, useEffect, useState, type ReactNode } from "react";
import { api, type WalletView } from "../lib/api";
import { Help } from "../components/Guide";
import { PageHead } from "../components/Section";
import { useAppState } from "../lib/state";
import { Card, Empty, SkeletonRows } from "../components/ui";

// The wallet library is large, so it loads only when there is a wallet to show.
const TradingWalletFlow = lazy(() => import("../wallet/TradingWalletFlow"));

/** A wallet library that cannot start must not take the whole app down with it. */
class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <Card className="p-5 text-sm">
        <p className="font-semibold">The wallet could not load.</p>
        <p className="muted-caption mt-1">Your money is not affected. Check your connection and try again.</p>
        <button type="button" className="btn-primary mt-4" onClick={() => location.reload()}>Try again</button>
      </Card>
    );
  }
}

export default function WalletPage() {
  const { refresh } = useAppState();
  const [view, setView] = useState<WalletView | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(
    () =>
      api.wallet().then((v) => {
        setView(v);
        setError("");
      }).catch((e: Error) => setError(e.message)),
    [],
  );
  // The rest of the app shows whether a wallet is connected.
  const connected = view?.connected;
  useEffect(() => {
    if (connected !== undefined) void refresh();
  }, [connected, refresh]);

  useEffect(() => {
    void load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [load]);

  return (
    <div className="animate-fade-up max-w-3xl space-y-5">
      <div>
        <PageHead id="wallet" back={{ to: "/account", label: "Account" }} title="Beast wallet" intro="You put money in, Beast trades it for you. It belongs to you, and Beast can't send your money away." />
        <div className="mt-1 flex flex-wrap gap-x-5">
          <Help topic="setup" label="How it works" />
          <Help topic="safety" label="Is it safe?" />
          <Help topic="venue" label="Exchange or wallet?" />
        </div>
      </div>

      {!view ? (
        error ? (
          <Card className="p-5 text-sm">
            <p>{error}</p>
            <button type="button" className="btn-secondary mt-3" onClick={() => void load()}>Try again</button>
          </Card>
        ) : (
          <SkeletonRows n={3} />
        )
      ) : view.enabled ? (
        <Boundary>
          <Suspense fallback={<SkeletonRows n={3} />}>
            <TradingWalletFlow view={view} reload={load} />
          </Suspense>
        </Boundary>
      ) : (
        <Empty title="Beast wallets are not switched on yet" hint="Practice trading works as normal, and you can connect an exchange under Account." />
      )}
    </div>
  );
}
