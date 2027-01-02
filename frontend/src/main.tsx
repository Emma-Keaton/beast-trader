import { Component, StrictMode, Suspense, lazy, useEffect, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { CurrencyProvider } from "./lib/CurrencyContext";
import "./index.css";

/**
 * Splash screen.
 *
 * The background is the exact colour sampled from the `logo_w_text` master
 * (#050D1F), so the app appears to fade up out of the launcher icon rather
 * than snapping between two shades. The logo itself is the generated
 * `/og-image.jpg` art rather than a re-drawn wordmark, so there is only ever
 * one source of truth for the brand.
 */
function Splash() {
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    // Hide once the app has painted, and never leave the user stuck on it.
    const t = setTimeout(() => setHidden(true), 1100);
    return () => clearTimeout(t);
  }, []);

  if (hidden) return null;
  return (
    <div
      className="fixed inset-0 z-[100] grid place-items-center transition-opacity duration-500"
      style={{ backgroundColor: "rgb(var(--brand-dark))" }}
      role="status"
      aria-label="Loading Beast-Trader"
    >
      <img
        src="/og-image.jpg"
        alt="Beast-Trader"
        className="w-[78vw] max-w-sm animate-fade-up"
      />
    </div>
  );
}

/** If a page breaks, say so and offer a way back. Without this the whole screen goes blank. */
class CrashScreen extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="grid min-h-dvh place-items-center p-6 text-center">
        <div className="max-w-sm">
          <h1 className="font-display text-xl font-bold">This page stopped working</h1>
          <p className="muted-caption mt-2">Your trades and money are not affected. They are looked after on our server, not on this screen.</p>
          <button type="button" className="btn-primary mt-5" onClick={() => location.assign("/")}>Reload the app</button>
        </div>
      </main>
    );
  }
}

/** Opened inside someone's own wallet, where there is no Telegram to sign in with. It needs none of the app. */
const LinkPage = lazy(() => import("./pages/LinkPage"));
const linkPass = window.location.pathname.match(/^\/link\/([\w.-]+)$/)?.[1];

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <CrashScreen>
      {linkPass ? <Suspense fallback={null}><LinkPage token={linkPass} /></Suspense> : (
        <BrowserRouter>
          <CurrencyProvider>
            <Splash />
            <App />
          </CurrencyProvider>
        </BrowserRouter>
      )}
    </CrashScreen>
  </StrictMode>,
);
