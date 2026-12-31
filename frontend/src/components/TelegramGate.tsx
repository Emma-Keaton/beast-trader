import { useEffect, useState, type ReactNode } from "react";
import { Send } from "lucide-react";
import { inTelegram, signIn } from "../lib/api";

/** The bot people start to sign in. Not a secret. */
const BOT = (import.meta.env.VITE_TELEGRAM_BOT as string | undefined) || "beast_trading_quant_bot";

/** On a developer's own computer the app also runs in a plain browser. The live server refuses that. */
const developing = ["localhost", "127.0.0.1"].includes(window.location.hostname);

/**
 * Telegram is the only way in. People press Start in the bot, open the app from
 * there, and Telegram tells the server who they are.
 */
export function TelegramGate({ children }: { children: ReactNode }) {
  const outside = !inTelegram && !developing;
  const [refused, setRefused] = useState(false);
  useEffect(() => {
    if (!outside) void signIn().then((r) => setRefused(r === "refused"));
  }, [outside]);

  if (!outside && !refused) return <>{children}</>;
  return (
    <main className="grid min-h-dvh place-items-center p-6">
      <div className="w-full max-w-sm">
        <img src="/icon-192.png" alt="" className="h-16 w-16 rounded-2xl" />
        <h1 className="mt-5 font-display text-2xl font-bold">{refused ? "Please open the app again" : "Open Beast Trader in Telegram"}</h1>
        <p className="muted-caption mt-2">{refused ? "Your sign-in has run out. Go back to the bot and open the app from there." : "You sign in with your Telegram account. There is no password to make up."}</p>
        <ol className="mt-5 list-decimal space-y-2 pl-5 text-sm">
          <li>Open the bot, <strong>@{BOT}</strong>.</li>
          <li>Press <strong>Start</strong>.</li>
          <li>Tap <strong>Open Beast Trader</strong>.</li>
        </ol>
        <a className="btn-primary mt-6 w-full" href={`https://t.me/${BOT}?start=app`}><Send size={16} /> Open the bot</a>
      </div>
    </main>
  );
}
