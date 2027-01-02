// Fixed lists of steps: `Steps` keys them by position.
/* oxlint-disable react/jsx-key */
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { CircleHelp } from "lucide-react";
import { Modal } from "./Modal";
import { cx } from "./ui";

export function Steps({ items }: { items: ReactNode[] }) {
  return (
    <ol className="space-y-3">
      {items.map((item, i) => (
        // Fixed instructions: their order is their identity.
        // oxlint-disable-next-line react/no-array-index-key
        <li key={i} className="flex gap-3">
          <span className="tnum grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand-500/15 text-xs font-bold text-brand-700 dark:text-brand-300">{i + 1}</span>
          <div className="min-w-0 pt-0.5">{item}</div>
        </li>
      ))}
    </ol>
  );
}

const WalletLink = ({ children = "Open your Beast wallet" }: { children?: ReactNode }) => (
  <Link to="/account/wallet" className="font-semibold text-brand-600 underline dark:text-brand-300">{children}</Link>
);

/** Every explanation in the app lives here, so the same question always gets the same answer. */
export const TOPICS = {
  setup: {
    title: "Set up real trading, step by step",
    body: (
      <>
        <p>You put money in a wallet of your own, and Beast trades it for you. There are four steps, and you can stop after any of them and go on later.</p>
        <Steps
          items={[
            <><strong>Create your Beast wallet.</strong> One tap, with your Telegram account. Nothing to install and no recovery phrase.</>,
            <><strong>Add a backup email.</strong> It gets you back to your money if you lose Telegram.</>,
            <><strong>Add money.</strong> Say where your money is now, and the page shows you each step. Beast needs at least $50.</>,
            <><strong>Let Beast trade.</strong> Choose how careful it is, then switch from practice to real money.</>,
          ]}
        />
        <WalletLink />
      </>
    ),
  },
  wallet: {
    title: "What is a Beast wallet?",
    body: (
      <>
        <p>A wallet only for trading with Beast, and it belongs to you. Think of it as a prepaid card: you load what you are willing to trade with, and the rest of your money stays where it is.</p>
        <p>In wallets such as Phantom and MetaMask you approve every trade by hand, so nothing can trade there while you sleep. Here you give permission once.</p>
        <p>You can take your money out, save your private keys, or stop Beast whenever you like.</p>
      </>
    ),
  },
  backup: {
    title: "How do I keep my money safe?",
    body: (
      <>
        <Steps
          items={[
            <><strong>Your Telegram account</strong> opens the wallet. Turn on two-step verification in Telegram's privacy settings.</>,
            <><strong>Your backup email</strong> is the second way in. If you lose Telegram, sign in with a code sent to that email.</>,
            <><strong>Your private keys</strong> work even without Telegram, email or Beast. Save both, for Solana and for the other networks, under Withdraw and wallet options. Keep them offline or in a password manager.</>,
          ]}
        />
        <p>Anyone who has your keys can take everything. Beast never asks for them, and nobody from Beast ever will.</p>
        <p>You can also add a lock: a code from an authenticator app before money leaves.</p>
      </>
    ),
  },
  safety: {
    title: "What can Beast do with my money?",
    body: (
      <>
        <p className="font-semibold text-slate-800 dark:text-slate-100">It can</p>
        <p>Swap coins inside your Beast wallet, within the daily limit you set.</p>
        <p>If you linked your own wallet, bring USDC from it into your Beast wallet, up to the amount you approved.</p>
        <p className="font-semibold text-slate-800 dark:text-slate-100">It cannot</p>
        <p>Send your coins to another address, see your private key, or touch anything else in a wallet you linked. The company that runs the wallet service enforces this, not us.</p>
        <p className="font-semibold text-slate-800 dark:text-slate-100">Limits on losses</p>
        <p>One trade uses at most a tenth of your money. Beast stops buying for the day after losing 5%, and pauses until you agree to go on after losing 20%. Prices can jump, so a loss can end up a little larger than that.</p>
        <p className="font-semibold text-slate-800 dark:text-slate-100">The risk that remains</p>
        <p>Trades can lose money, including all of it. If someone broke into our server they still could not send your coins away, but they could make bad swaps. Keep only what you can afford to lose in this wallet.</p>
      </>
    ),
  },
  fund: {
    title: "How do I add money?",
    body: (
      <>
        <p>Send <strong>USDT or USDC</strong> to your Beast wallet. Both are coins that stay at about $1. Beast turns USDT into USDC by itself, and every sale comes back as USDC.</p>
        <p><strong>The network must match on both sides.</strong> A network is the road the money travels on. If you copy your Solana address here, choose Solana where you send from. Money sent on another network may be lost.</p>
        <p><strong>Send a small test first.</strong> When it shows up, send the rest.</p>
        <p><strong>Network fees</strong> are small charges that the network itself takes, paid in its own coin. On networks where the page says "handled by Beast", we pay the first one and Beast then swaps a few cents of your dollars whenever more is needed. On the others, send a little of that coin too.</p>
        <p><strong>Why $50?</strong> The smallest trade is $5, and Beast never puts more than a tenth of your money into one.</p>
      </>
    ),
  },
  link: {
    title: "Linking your own wallet",
    body: (
      <>
        <p>You sign one approval in your own wallet. The network then lets your Beast wallet take USDC from it, up to the amount you chose and no more.</p>
        <Steps
          items={[
            <>Choose the network and the most Beast may use.</>,
            <>Tap your wallet app. The page opens inside it.</>,
            <>Connect, check the amount, and approve. A little of the network's coin is sent along for fees if your Beast wallet has none. On networks other than Solana that is a second approval.</>,
          ]}
        />
        <p><strong>After that it is automatic.</strong> When Beast buys, it takes what the trade needs from your wallet. The coin, and the money when it is sold, stay in your Beast wallet, and you can withdraw them whenever you like.</p>
        <p><strong>It covers USDC on one network.</strong> Other coins in your wallet can't be touched. Link again for another network.</p>
        <p><strong>To stop it,</strong> press Unlink and approve the removal. You can also cancel it inside your wallet, where it is called an allowance, approval or connected app.</p>
        <p>Your wallet may show a warning, because dishonest websites use allowances too. Only approve a link you made yourself, and never one that somebody sent you.</p>
      </>
    ),
  },
  arbitrage: {
    title: "How do price gaps work?",
    body: (
      <>
        <p>The same coin can cost a little less on one exchange than on another. Beast buys on the cheap one and sells on the dear one at the same moment.</p>
        <p><strong>An example with made-up numbers:</strong> a coin costs $10.00 on OKX and $10.08 on KuCoin. Beast buys $100 of it on OKX, and sells the same number of coins on KuCoin. You have as many coins as before, and about 80 cents more, less around 20 cents in fees.</p>
        <p><strong>Why it holds a coin:</strong> moving a coin between exchanges takes minutes, and a gap lasts seconds. So both sides have to be ready. When you tap Start, Beast shows you the coin and the amount, and buys it with no more than half of what you allow. From then on it evens out both sides by itself.</p>
        <p><strong>What you need:</strong> two connected exchanges with USDT on both.</p>
        <p><strong>What can go wrong:</strong> one side may go through and the other not. Beast then trades the difference back, which can cost money. And while you hold the coin, its price can fall.</p>
      </>
    ),
  },
  permission: {
    title: "What am I agreeing to?",
    body: (
      <>
        <p>Beast gets permission to swap coins in your Beast wallet without asking you each time. That is what lets it trade, and sell at your stop loss, when the app is closed.</p>
        <p>The permission covers swaps through two well-known services, Jupiter on Solana and KyberSwap on the other networks. The only other thing it allows is bringing in USDC from a wallet you linked. Everything else is refused.</p>
        <p>It stays until you press <strong>Stop and remove permission</strong> on the Beast wallet page.</p>
      </>
    ),
  },
  venue: {
    title: "Exchange or Beast wallet?",
    body: (
      <>
        <p><strong>An exchange key</strong> trades the big coins listed on exchanges like Binance or Coinbase, using money you already have there.</p>
        <p><strong>A Beast wallet</strong> trades on-chain coins on Solana, Ethereum, Base, BNB Chain, Arbitrum, Polygon and Avalanche. Most new and small coins are only found there.</p>
        <p>You can set up one or both. The app picks the right one for each coin.</p>
      </>
    ),
  },
  exchange: {
    title: "How do I connect an exchange?",
    body: (
      <>
        <Steps
          items={[
            <>On the exchange's website, open <strong>API management</strong> (often under your profile or Security).</>,
            <>Create a new key. Allow <strong>reading</strong> and <strong>spot trading</strong> only.</>,
            <>Leave <strong>withdrawals switched off</strong>. The app never needs them.</>,
            <>Copy the key and the secret into the boxes here, then press Connect.</>,
          ]}
        />
        <p>Each exchange is a little different. Press <strong>Connect</strong> beside yours, then <strong>Where do I find these?</strong> for its own steps.</p>
        <p>Keys are encrypted before they are stored and are never shown again. You can delete the key on the exchange at any time to cut off access.</p>
      </>
    ),
  },
  aikey: {
    title: "How do I get an API key?",
    body: (
      <>
        <p>An API key is a long password that lets Beast ask your AI provider a question for you.</p>
        <Steps
          items={[
            <>Choose a provider. Those marked with a free plan or free models can be used without paying.</>,
            <>Press <strong>Get a key</strong>, sign in on the provider's website, and create a new key.</>,
            <>Copy it straight away. Most providers show it only once.</>,
            <>Paste it here and press <strong>Test and connect</strong>.</>,
          ]}
        />
        <p>Beast asks one question a week, so a free plan is enough. Testing a model also takes one small question. If your provider lets you set a spending limit for the key, set a low one.</p>
        <p><strong>Ollama on your own computer:</strong> Beast runs on the internet and can't see your computer. Use Ollama Cloud, or give your own server a public https address and choose "My own Ollama or another address". Protect that address with a key.</p>
      </>
    ),
  },
  live: {
    title: "Practice, confirm, or automatic?",
    body: (
      <>
        <p><strong>Practice</strong> uses pretend money at real prices. Nothing you own is touched. Everyone starts here.</p>
        <p><strong>Real money, I confirm each trade.</strong> The app suggests, and nothing happens until you press Confirm. Suggestions last 15 minutes.</p>
        <p><strong>Real money, automatic.</strong> The app buys and sells alone, inside your limits, on your exchange and on every chain where your Beast wallet holds USDC. It keeps going while the app is closed, so only fund what you can afford to lose.</p>
        <p>Either way, once a coin is bought, the app sells it at its stop loss, target or time limit by itself. That only works while you are in real-money mode with the exchange or wallet connected.</p>
        <p><strong>Real money unlocks</strong> when the AI's own practice trades in your account have made a profit over at least 20 finished trades and 7 days. Even then, only strategies marked Proven use it. A good record is not a promise.</p>
      </>
    ),
  },
  withdraw: {
    title: "How do I get my money back?",
    body: (
      <>
        <Steps
          items={[
            <>On the Home page tap <strong>Sell everything</strong>, so your money is back in USDC.</>,
            <>On the Beast wallet page choose <strong>Withdraw</strong>, then the network and coin.</>,
            <>Paste the address from Phantom, MetaMask or your exchange. Check that it is for the same network.</>,
            <>Send a small amount first if the address is new to you.</>,
            <>Check the details and approve. Only you can approve a withdrawal. Beast's permission does not cover it.</>,
          ]}
        />
        <p>Take out USDC first and the network's own coin last, because sending costs a small fee in that coin.</p>
      </>
    ),
  },
} satisfies Record<string, { title: string; body: ReactNode }>;

export type Topic = keyof typeof TOPICS;

/** A question button that explains the thing beside it. */
export function Help({ topic, label, className }: { topic: Topic; label?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const { title, body } = TOPICS[topic];
  return (
    <>
      <button
        type="button"
        aria-label={label ? undefined : title}
        onClick={() => setOpen(true)}
        className={cx(
          "inline-flex items-center gap-1.5 rounded-full text-brand-600 hover:text-brand-700 dark:text-brand-300",
          label ? "py-2 text-sm font-medium" : "h-8 w-8 justify-center align-middle",
          className,
        )}
      >
        <CircleHelp size={18} /> {label}
      </button>
      {open && (
        <Modal title={title} onClose={() => setOpen(false)} footer={<button type="button" className="btn-primary" onClick={() => setOpen(false)}>Got it</button>}>
          {body}
        </Modal>
      )}
    </>
  );
}
