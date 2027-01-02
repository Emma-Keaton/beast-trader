// Fixed lists of steps: `Steps` keys them by position.
/* oxlint-disable react/jsx-key */
import { useState, type ReactNode } from "react";
import { CircleHelp, ExternalLink } from "lucide-react";
import { Steps } from "./Guide";
import { Modal } from "./Modal";

type Guide = { url: string; steps: ReactNode[]; money: ReactNode; lasts?: ReactNode };

/** Where each exchange hides its keys, and what to tick. Names are the ones shown on their own pages. */
const GUIDES: Record<string, Guide> = {
  binance: {
    url: "https://www.binance.com/en/my/settings/api-management",
    steps: [
      <>Here in Beast, press <strong>Connect</strong> beside Binance, then <strong>Make my key</strong>. Copy the text that appears.</>,
      <>On Binance, open <strong>API Management</strong> and press <strong>Create API</strong>. Binance wants your identity check and two-step login done first.</>,
      <>Choose <strong>Self-generated</strong>, paste the text, and give it a name such as Beast.</>,
      <>Press <strong>Edit restrictions</strong> and tick <strong>Enable Spot &amp; Margin Trading</strong>. Leave <strong>Enable Withdrawals</strong> empty.</>,
      <>Copy the <strong>API Key</strong> Binance shows and paste it here. There is no secret to copy: Beast already has its half.</>,
    ],
    money: <>Keep your USDT in the <strong>Spot</strong> wallet.</>,
    lasts: <>Binance's ordinary "System generated" keys can only read unless they are tied to a fixed internet address, which Beast doesn't have. That is why it uses this kind.</>,
  },
  okx: {
    url: "https://www.okx.com/account/my-api",
    steps: [
      <>On OKX, open your profile, then <strong>API</strong>, and press <strong>Create API key</strong>.</>,
      <>Give it a name such as Beast and make up a <strong>passphrase</strong>. Write it down: OKX never shows it again.</>,
      <>Under permissions, tick <strong>Read</strong> and <strong>Trade</strong>. Leave <strong>Withdraw</strong> empty.</>,
      <>Leave the IP address box empty.</>,
      <>Copy the API key and the secret key, and paste both here with your passphrase.</>,
    ],
    money: <>Keep your USDT in the <strong>Trading</strong> account. New deposits land in Funding, so use <strong>Transfer</strong> to move them.</>,
    lasts: <>OKX deletes a key without an IP address after 14 days of not being used.</>,
  },
  bybit: {
    url: "https://www.bybit.com/app/user/api-management",
    steps: [
      <>On the Bybit website (not its app), open your profile, then <strong>API</strong>, and press <strong>Create New Key</strong>.</>,
      <>Choose <strong>System-generated API Keys</strong> and give it a name such as Beast.</>,
      <>Choose <strong>Read-Write</strong> and no IP restriction.</>,
      <>Under Unified Trading, tick <strong>Spot</strong> trading. Leave <strong>Withdrawal</strong> empty.</>,
      <>Copy the API key and the secret and paste them here.</>,
    ],
    money: <>Keep your USDT in the <strong>Unified Trading</strong> account. If it is in Funding, use <strong>Transfer</strong>.</>,
    lasts: <>A Bybit key without an IP address usually runs out after about 90 days. Then you make a new one.</>,
  },
  kucoin: {
    url: "https://www.kucoin.com/account/api",
    steps: [
      <>On KuCoin, open your profile, then <strong>API Management</strong>, and press <strong>Create API</strong>.</>,
      <>Give it a name such as Beast and make up a <strong>passphrase</strong>. Write it down: KuCoin never shows it again.</>,
      <>Tick <strong>General</strong> and <strong>Spot</strong>. Leave withdrawal and transfer empty.</>,
      <>Choose no IP restriction and confirm with your codes.</>,
      <>Copy the key and the secret, and paste both here with your passphrase.</>,
    ],
    money: <>Keep your USDT in the <strong>Trading</strong> account. If it is in Funding, use <strong>Transfer</strong>.</>,
    lasts: <>KuCoin switches off trading for a key without an IP address after 30 days of not being used.</>,
  },
  coinbase: {
    url: "https://portal.cdp.coinbase.com/access/api",
    steps: [
      <>Open Coinbase's <strong>Developer Platform</strong> and sign in with your normal Coinbase account.</>,
      <>Under <strong>API keys</strong>, create a <strong>Secret API key</strong> and give it a name such as Beast.</>,
      <>Open the advanced settings. Tick <strong>View</strong> and <strong>Trade</strong>, leave <strong>Transfer</strong> empty, and choose <strong>ECDSA</strong> as the signature type.</>,
      <>Copy the key's name (it starts with "organizations/") into API key, and the whole private key, with its BEGIN and END lines, into API secret.</>,
    ],
    money: <>Trades are paid for with USDT, so keep some there.</>,
  },
  kraken: {
    url: "https://pro.kraken.com/app/settings/api",
    steps: [
      <>On Kraken, open <strong>Settings</strong>, then <strong>API</strong>, and create a new key.</>,
      <>Under funds, tick <strong>Query</strong> only. Leave deposit and withdraw empty.</>,
      <>Under orders, tick everything about querying, creating and cancelling orders.</>,
      <>Copy the API key and the private key and paste them here.</>,
    ],
    money: <>Trades are paid for with USDT, so keep some there.</>,
  },
};

export const guideUrl = (id: string) => GUIDES[id]?.url;

export function ExchangeGuide({ id, label }: { id: string; label: string }) {
  const [open, setOpen] = useState(false);
  const g = GUIDES[id];
  if (!g) return null;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="inline-flex min-h-10 items-center gap-1.5 text-sm font-medium text-brand-600 dark:text-brand-300"><CircleHelp size={18} /> Where do I find these?</button>
      {open && (
        <Modal title={`Your ${label} key`} onClose={() => setOpen(false)}
          footer={<><a className="btn-secondary" href={g.url} target="_blank" rel="noreferrer">Open {label} <ExternalLink size={14} /></a><button type="button" className="btn-primary" onClick={() => setOpen(false)}>Got it</button></>}>
          <p>This takes about five minutes and is easiest on a computer, or with {label} open in your browser.</p>
          <Steps items={g.steps} />
          <p className="font-semibold text-slate-800 dark:text-slate-100">Where your money should be</p>
          <p>{g.money}</p>
          {g.lasts && <p>{g.lasts}</p>}
          <p>Never give a key that can withdraw to any app, and never send it to anyone in a message. {label} may move its buttons around, so a name can differ a little.</p>
        </Modal>
      )}
    </>
  );
}
