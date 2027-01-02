/**
 * Every feature in the app, explained once. The tour, the question mark on each
 * page and the Help page all read from here, so they can never disagree.
 */
export type Feature = { id: string; path: string; title: string; what: string; how: string; use: string };

export const FEATURES = [
  {
    id: "home", path: "/", title: "Home",
    what: "The short version of everything: how your practice is going, what Beast bought, and anything that needs you.",
    how: "You start with $1,000 of practice money at real prices, so nothing you own is at risk. Tap Change balance to choose another amount and start again.",
    use: "Look here first. It shows what your balance is worth now, and anything waiting for you is at the top.",
  },
  {
    id: "coins", path: "/discover", title: "Find coins",
    what: "See which coins rose the most in the last 24 hours or 7 days, or search for any coin.",
    how: "Tap Let Beast trade it, and the AI adds that coin to the ones it looks at. It does not buy straight away: it waits until one of its strategies sees a good moment. Buy now gets you a coin at once, for the amount you choose.",
    use: "Pick a few coins, or none: Beast also has its own list. A coin that is rising fast can fall just as fast.",
  },
  {
    id: "following", path: "/discover/following", title: "Your coins",
    what: "Your own list, with what Beast thinks of each coin: buy, sell or wait, and why.",
    how: "The switch on each coin decides whether the AI may trade it. You can also tell Beast to trade only the coins you picked.",
    use: "Read the reason, then tap Trade this if you agree. Waiting is a normal answer, and often the right one.",
  },
  {
    id: "moves", path: "/discover/moves", title: "Big money",
    what: "Very large trades and transfers by people and companies with a lot of money, often called whales.",
    how: "Beast adds these up for each coin. When big money is mostly selling, it does not buy.",
    use: "Use it to see why a coin is moving. It shows what already happened, not what comes next.",
  },
  {
    id: "strategies", path: "/ai", title: "The AI's strategies",
    what: "A strategy is a simple rule for when to buy and when to sell. The AI runs several and keeps score.",
    how: "Each is tested on past prices, then trades practice money all day. It learns from its results, and a new version only takes over if it does better.",
    use: "Switch off any you don't like. Only a strategy marked Proven can ever use real money.",
  },
  {
    id: "tips", path: "/ai/tips", title: "Tips from other people",
    what: "Follow public Telegram channels, or paste a tip. Beast turns the message into a clear trade.",
    how: "The AI picks out the coin, the price to buy at, and when to get out, then checks it against what big money is doing. It also counts how often each source is right.",
    use: "Test a source with practice money first. Its score tells you whether it deserves real money.",
  },
  {
    id: "confirm", path: "/trades", title: "Trades to confirm",
    what: "Beast can ask you before every trade, with practice or real money. Those questions appear here.",
    how: "Each one shows how much, why, and what it costs. If you do nothing, it expires after 15 minutes and nothing is bought.",
    use: "Tap Confirm or Decline. To be asked, choose Ask me first under Account, Trading rules.",
  },
  {
    id: "trades", path: "/trades/open", title: "Your trades",
    what: "Everything you hold now, and how every finished trade turned out.",
    how: "Each trade has a stop loss, a price where it is sold to limit the damage, and a target, where it is sold for a profit. Beast watches both every minute.",
    use: "You see what each open trade would make if sold now, and whether it is practice or real money. Tap Sell now to end one early. Finished trades show what you made or lost after fees.",
  },
  {
    id: "wallet", path: "/account/wallet", title: "Beast wallet",
    what: "The wallet Beast trades from. It belongs to you, and one tap creates it.",
    how: "Put money in from an exchange or from your own wallet. Beast can swap coins inside it, but can never send your money away. A backup email gets you back in if you lose Telegram.",
    use: "Not needed for practice. When you are ready, the page walks you through it, even if you have never owned crypto.",
  },
  {
    id: "exchanges", path: "/account/exchanges", title: "Exchanges",
    what: "Connect an account you already have, such as Binance or Coinbase, to trade the well-known coins there.",
    how: "You make a key on the exchange that allows trading but not withdrawals. It works side by side with the Beast wallet, and Beast picks the right one for each coin.",
    use: "Follow the steps on the page. Never tick the withdrawals box.",
  },
  {
    id: "ai-model", path: "/account/ai", title: "AI model",
    what: "Connect an AI model of your own, free or paid, that suggests new trading strategies.",
    how: "Once a week it gets one question with Beast's list of market signals, and how earlier ideas did in tests. Its suggestions must pass the same tests as every other strategy. It never sees your name, money or trades, and can't trade.",
    use: "Choose a provider, paste a key, and pick one of the models that pass the test. Beast works without it too.",
  },
  {
    id: "rules", path: "/account/rules", title: "Trading rules",
    what: "Practice or real money, how much risk to take, and whether Beast asks you first.",
    how: "Practice follows the same rules as real money, so you learn the real thing. Real money stays locked until your practice trades have made a profit. You can go back to practice at any time.",
    use: "Start with low risk and Ask me first. Change one thing at a time.",
  },
  {
    id: "alerts", path: "/account/app", title: "Alerts and currency",
    what: "Choose which messages you get in Telegram, and show prices in your own currency.",
    how: "Only the display changes. Trades are always worked out in dollars.",
    use: "Keep trade alerts on, so you hear about every purchase and sale.",
  },
] as const satisfies readonly Feature[];

export type FeatureId = (typeof FEATURES)[number]["id"];
export const feature = (id: FeatureId): Feature => FEATURES.find((f) => f.id === id)!;

/** Same names as the server's strategies. */
export const STRATEGY_NAMES: Record<string, string> = {
  trend: "Ride the trend",
  breakout: "New highs",
  dip: "Buy the dip",
  surge: "Follow big money",
  spotter: "AI entry points",
  onchain: "Rising on-chain coins",
  scout: "On-chain entry points",
  arb_gap: "Price gaps between exchanges",
  arb_carry: "Collect futures fees",
};
/** Strategies the AI wrote get their name from the report, and this one elsewhere. */
export const strategyName = (id: string) => STRATEGY_NAMES[id] ?? "A strategy the AI wrote";
