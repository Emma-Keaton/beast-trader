import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { inTelegram } from "./api";

type WebApp = {
  ready(): void;
  expand(): void;
  setHeaderColor?(color: string): void;
  setBackgroundColor?(color: string): void;
  disableVerticalSwipes?(): void;
  BackButton: { show(): void; hide(): void; onClick(fn: () => void): void; offClick(fn: () => void): void };
};

/** Same colour as the splash screen, so Telegram's frame and the app match. */
const BRAND_DARK = "#050D1F";

let loading: Promise<WebApp | null> | null = null;

/** Telegram's own script, fetched only inside Telegram. The app still works if it cannot load. */
function webApp(): Promise<WebApp | null> {
  loading ??= new Promise((resolve) => {
    if (!inTelegram) return resolve(null);
    const script = document.createElement("script");
    script.src = "https://telegram.org/js/telegram-web-app.js";
    script.onload = () => {
      const app = (window as unknown as { Telegram?: { WebApp?: WebApp } }).Telegram?.WebApp ?? null;
      if (app) {
        app.ready();
        app.expand();
        try {
          app.setHeaderColor?.(BRAND_DARK);
          app.setBackgroundColor?.(BRAND_DARK);
          // Otherwise scrolling a list down can close the app.
          app.disableVerticalSwipes?.();
        } catch {
          // Cosmetic, and older Telegram versions reject them.
        }
      }
      resolve(app);
    };
    script.onerror = () => resolve(null);
    document.head.append(script);
  });
  return loading;
}

/** Fill the Telegram window and wire its back button to the app's pages. */
export function useTelegramFrame() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    let undo: (() => void) | undefined;
    let left = false;
    webApp().then((app) => {
      if (!app || left) return;
      if (pathname === "/") return app.BackButton.hide();
      // One level up: a page inside Account goes back to Account.
      const back = () => navigate(pathname.split("/").slice(0, -1).join("/") || "/");
      app.BackButton.onClick(back);
      app.BackButton.show();
      undo = () => app.BackButton.offClick(back);
    });
    return () => {
      left = true;
      undo?.();
    };
  }, [pathname, navigate]);
}
