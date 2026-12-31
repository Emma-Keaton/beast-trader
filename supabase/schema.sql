-- beast-trader schema. SAFE TO RUN REPEATEDLY.
--
-- Every statement here is guarded (`create ... if not exists`, `alter ... add
-- column if not exists`), so this file can be pasted into the Supabase SQL editor
-- as many times as you like. It creates what is missing and leaves everything
-- else alone. It never drops, truncates or rewrites a table, so running it
-- against a database that already holds paper calls, orders, models or user
-- credentials will not damage them.
--
-- Order of operations, if this is your first run:
--   1. Create the Supabase project.
--   2. Paste this whole file into SQL Editor and run it. Repeat it whenever you
--      want — after a deploy, or to pick up new columns.
--   3. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY on the backend.
--   4. Restart the backend and confirm GET /api/health reports storage=supabase.
--
-- Tables created:
--   watchlist       what the user is tracking
--   orders          executed and simulated orders; also a training source
--   research_logs   past research notes
--   device_settings credentials, mode, risk level - one row per device
--   paper_calls     every prediction with its features and realised outcome
--   proposals       assisted-mode trades awaiting a wallet signature
--   model_registry  champion and challengers, so learning survives restarts
--   dex_snapshots   point-in-time DEX observations for feature lookup
--   whale_flows     per-wallet DEX flow events
--   whale_profiles  per-wallet rollups
--   kronos_calls    Kronos sidecar forecasts joined to realized returns later
--   app_state       kill switch, breaker state and job leases
--   signal_sources  channels and feeds a user follows
--   raw_signals     messages as received, de-duplicated
--   ai_signals      messages interpreted into one structured format
--   money_movements tracked token flows (exchange/bridge/whale)
--   strategy_versions  each trading strategy: its rules, trained model and test results
--   lab_trades      the practice trades strategies are judged on
--
-- SECURITY, LAYER 2: the service-role key.
--
-- It is the only client, and it carries BYPASSRLS, so it is unaffected by the
-- RLS statements at the bottom of this file. That is also why leaking it is
-- catastrophic: it bypasses everything below. It must live only in the server
-- environment. Never in the frontend, never in a committed file, never in a
-- screenshot. Rotate it in Project Settings -> API if that ever happens.
--
-- Rows are scoped by `device_id`, which the backend binds to a signed device
-- JWT. That is the authorisation model; see docs/how-it-works.md.
create table if not exists watchlist (
  id uuid primary key default gen_random_uuid(),
  device_id text not null,
  symbol text not null,
  name text,
  token_id text,          -- coingecko id for CEX-listed tokens
  chain text default 'coingecko',
  source text default 'coingecko',
  created_at timestamptz default now()
);

create table if not exists orders (
  id uuid primary key default gen_random_uuid(),
  device_id text not null,
  symbol text not null,
  chain text,
  venue text,             -- cex | dex
  side text,              -- BUY | SELL
  qty numeric,
  notional_usd numeric,
  limit_price numeric,
  stop_loss numeric,
  take_profit numeric,
  confidence numeric,
  rationale text,
  mode text,              -- paper | live
  status text,            -- filled_paper | queued_live | filled_live | settled
  filled_price numeric,
  filled_at timestamptz,
  pnl_usd numeric,
  note text,
  -- Training columns.
  probability numeric,
  model text,
  features jsonb,
  features_version text,
  -- Outcome columns.
  exit_price numeric,
  pnl_pct numeric,
  due_at timestamptz,
  settled_at timestamptz,
  created_at timestamptz default now()
);

create table if not exists research_logs (
  id uuid primary key default gen_random_uuid(),
  device_id text not null,
  token text not null,
  data_json jsonb not null,
  signal text,
  confidence numeric,
  created_at timestamptz default now()
);

create table if not exists device_settings (
  id uuid primary key default gen_random_uuid(),
  device_id text not null unique,
  settings jsonb not null default '{}'::jsonb,  -- secrets stored AES-256-GCM encrypted by the backend
  created_at timestamptz default now()
);

-- The learning substrate. Every prediction the app makes is recorded here with
-- the exact feature vector that produced it, and settled later against the
-- price it actually reached. The retrainer learns only from settled rows, so
-- this table is the only durable record of what the app has learned *from*.
-- Without it in Supabase, a Render spin-down deletes the training set.
--
-- This is deliberately NOT device-scoped for learning purposes: the app reads
-- across every device (`listAllRows`) because one shared model trained on all
-- users' outcomes is better than N models each trained on a handful of calls.
-- device_id is still recorded, for per-user attribution and audit.
create table if not exists paper_calls (
  id uuid primary key default gen_random_uuid(),
  device_id text not null,
  symbol text not null,
  side text,              -- LONG | SHORT
  confidence numeric,
  probability numeric,    -- calibrated P(up), for calibration scoring
  model text,             -- which model produced the call
  entry_price numeric,
  exit_price numeric,
  return_pct numeric,      -- net log-ish return after the 0.1% taker fee
  buy_hold_pct numeric,    -- the "just hold" control, same fee
  beaten_market boolean,   -- did this beat holding the coin?
  won boolean,             -- net > 0
  features jsonb,         -- feature vector at prediction time (the training input)
  opened_at timestamptz,
  due_at timestamptz,     -- when the call matures
  settled_at timestamptz,
  status text,            -- open | settled
  created_at timestamptz default now()
);

-- Assisted mode: trades the auto-trader wants to make, waiting on a human
-- signature in the user's wallet.
--
-- Distinct from `orders` because a proposal has NOT executed. An order is a
-- record of something that happened; a proposal is a record of something the app
-- decided and asked permission for. Conflating them would put unsigned intentions
-- into the training set as if they were fills, which would teach the retrainer
-- from trades that never happened.
--
-- No key material is stored here, deliberately. `signature` holds the signed
-- transaction payload recorded *after* the wallet signs, for audit — it is never
-- read, never forwarded, and never used to authorise anything. The app cannot
-- act on this row; only the user's wallet can, which is the whole design.
create table if not exists proposals (
  id text primary key,              -- app-generated, e.g. 'prop_m1x2ab_q7f9'
  device_id text not null,
  symbol text not null,
  side text not null,               -- BUY | SELL
  amount numeric,
  notional_usd numeric,
  limit_price numeric,
  venue text,                       -- exchange id or 'wallet'
  status text not null default 'pending_signature',
      -- pending_signature | executed | declined | failed | expired
  rationale jsonb,                  -- { model, prob_up, confidence, expected_move,
                                     --   round_trip_cost_bps, edge_after_cost }
  signature text,                   -- audit only; never used to authorise anything
  venue_order_id text,
  note text,
  created_at timestamptz default now(),
  expires_at timestamptz not null,  -- proposals lapse; see PROPOSAL_TTL_MS
  decided_at timestamptz
);

-- Partial index: the inbox is always "what is still signable", and that is a
-- small set. Indexing only live rows keeps the query cheap as decided proposals
-- accumulate over months.
create index if not exists proposals_live_idx
  on proposals (device_id, created_at desc)
  where status = 'pending_signature';

-- Durable model registry. Render's filesystem is ephemeral: a free instance
-- loses local files on every spin-down, restart and redeploy. Storing the
-- champion and challengers here is what allows the app to learn across days
-- rather than across 15-minute idle windows.
create table if not exists model_registry (
  id text primary key,               -- 'champion' or a challenger id
  role text not null,                -- champion | challenger
  payload jsonb not null,            -- scaler, weights, bias, features, metrics
  label text,
  parent text,
  track_record jsonb,                -- challenger's settled returns
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create index if not exists watchlist_device_idx on watchlist (device_id);
create index if not exists orders_device_idx on orders (device_id, created_at desc);
create index if not exists research_device_idx on research_logs (device_id, created_at desc);
create index if not exists paper_calls_device_idx on paper_calls (device_id, created_at desc);
-- The retrainer's hot path: settled rows across all devices, newest first.
create index if not exists paper_calls_settled_idx on paper_calls (status, created_at desc);
-- Orders are a second training source once they carry features and an outcome.
-- The retrainer sweeps settled orders across all devices, so the index is on
-- status alone rather than per-device.
create index if not exists orders_settled_idx on orders (status, created_at desc);

-- ── Migrations ──────────────────────────────────────────────────────────────
-- `create table if not exists` is a no-op on a table that already exists, so a
-- database created from an earlier version of this file will be missing columns
-- added later. These are additive and idempotent: safe to run on a fresh
-- database and on an existing one.

-- Columns the app writes that are not in the base `create table` above, because
-- they were added after the tables were first written. Every one is guarded, so
-- running this file twice is a no-op and running it against an older deployment
-- brings that deployment up to date without touching its rows.
--
-- `horizon_days` matters more than it looks: two horizons are in play (3d entry,
-- 14d strategic) and this records which window each call was scored over. Without
-- it the two ledgers are indistinguishable after the fact and cannot be audited.
alter table paper_calls add column if not exists horizon_days integer;

-- Orders became a training source, so they need the same columns paper calls
-- already had. Run this if the app logs a "column does not exist" error for
-- `features` or `pnl_pct` on the orders table.
alter table orders add column if not exists probability numeric;
alter table orders add column if not exists model text;
alter table orders add column if not exists features jsonb;
alter table orders add column if not exists features_version text;
alter table orders add column if not exists exit_price numeric;
alter table orders add column if not exists pnl_pct numeric;
alter table orders add column if not exists due_at timestamptz;
alter table orders add column if not exists settled_at timestamptz;

-- Filled only after the venue accepts a live order, for reconciliation against
-- the exchange's own history. Null on every paper and blocked order, which is
-- correct: those never reached a venue.
alter table orders add column if not exists venue_order_id text;
alter table orders add column if not exists testnet boolean;

-- The paper-call training substrate, added alongside the model registry.
alter table paper_calls add column if not exists features jsonb;
alter table paper_calls add column if not exists features_version text;
alter table paper_calls add column if not exists pnl_pct numeric;
alter table paper_calls add column if not exists exit_ts timestamptz;


-- ─────────────────────────────────────────────────────────────────────────────
-- SECURITY, LAYER 1: row level security.
--
-- Placed last, because RLS can only be enabled on a table that exists. Running
-- this file top-to-bottom creates the tables first and then secures them.
--
-- The backend connects with the SERVICE ROLE key, which carries BYPASSRLS and is
-- therefore unaffected by anything below. The app keeps working exactly as it did.
--
-- What this actually buys: Supabase issues an `anon` key with every project, and
-- it ends up in client bundles, browser devtools and screenshot posts by accident.
-- With no RLS, that key can read every table here - including device_settings,
-- which holds exchange API keys and live-trading consent for every user on the
-- deployment. With RLS enabled and no policy defined, that key reads nothing.
--
-- So this is protection against a *leaked public key*. It is NOT per-device
-- authorisation: the backend does that itself, filtering on device_id. Be
-- clear-eyed that a device_id is a header value, not an authenticated identity -
-- that is the existing threat model and this file does not change it.
--
-- There are deliberately NO policies below. An empty policy set means "deny", and
-- the service role does not need one. If you ever add a policy, remember you are
-- re-opening access to everything it covers. Read it as a security change.

alter table watchlist       enable row level security;
alter table orders          enable row level security;
alter table research_logs   enable row level security;
alter table device_settings enable row level security;
alter table paper_calls     enable row level security;
alter table proposals       enable row level security;
alter table model_registry  enable row level security;

-- Not forced. FORCE ROW LEVEL SECURITY also binds the table owner, which would
-- lock you out of reading your own data in the SQL editor - exactly when you most
-- need to look. ENABLE already covers anon and authenticated, which are the roles
-- that matter, and leaves the service role and the owner working as before.

-- Verify after running. Every row should show rls = t and policies = 0.
--
--   select c.relname,
--          c.relrowsecurity as rls,
--          (select count(*) from pg_policies where tablename = c.relname) as policies
--     from pg_class c
--    where c.relname in ('watchlist','orders','research_logs','device_settings',
--                        'paper_calls','proposals','model_registry')
--    order by 1;
--
-- Then confirm the backend still works: restart it, check GET /api/health reports
-- storage: supabase, and check /api/watchlist returns 200. If either fails, the
-- ── DEX observation store ────────────────────────────────────────────────────
-- Point-in-time DEX snapshots, collected from DexScreener and Helius and joined
-- to price bars BY TIMESTAMP when features are built.
--
-- Two things make this table work rather than poison the model:
--
-- 1. `raw` keeps the full provider payload. If a feature turns out to be
--    mis-derived, the original numbers are still there to rebuild it from.
--    Dropping the raw payload makes a past data-quality bug unrecoverable.
--
-- 2. Deliberately NOT device-scoped. Same reasoning as paper_calls: these are
--    facts about a market, not facts about a user, and every device should be
--    able to train on them.
--
-- The (symbol, ts) index is the important part: features are built by asking
-- "what was true at bar t", so every feature query is a point-in-time lookup.

create table if not exists dex_snapshots (
  id uuid primary key default gen_random_uuid(),
  symbol text not null,
  chain text not null,
  ts timestamptz not null,          -- when this observation was taken
  liquidity_usd numeric,
  volume_usd numeric,               -- volume in the provider's own window
  price_change_5m numeric,
  price_change_1h numeric,
  price_change_24h numeric,
  buys integer,                     -- buy txns in the window
  sells integer,
  price_usd numeric,
  raw jsonb,                        -- full provider payload, kept for rebuilds
  created_at timestamptz default now()
);

-- The feature-lookup shape: newest snapshot at or before a given time.
create index if not exists dex_snapshots_symbol_ts on dex_snapshots (symbol, ts desc);
create index if not exists dex_snapshots_chain_ts  on dex_snapshots (chain, ts desc);

-- Added after the base create: without these, a DEX feature cannot be derived
-- from a historical snapshot without re-fetching, and `liquidity_trend` needs a
-- reference point that is older than the current observation.
alter table dex_snapshots add column if not exists pair_address text;
alter table dex_snapshots add column if not exists dex_id text;
alter table dex_snapshots add column if not exists quote_volume_usd numeric;
alter table dex_snapshots add column if not exists source text;   -- dexscreener | helius

-- Whale / wallet flow. Separate from dex_snapshots because the shape and the
-- cost are different: a wallet event is a discrete transfer of significance,
-- whereas a snapshot is a periodic reading of a pool.
--
-- `wallet` is NOT a user of this app. It is a market participant being observed,
-- exactly as a pool is. No key material, no signing, no wallet handling of any
-- kind is implied or stored here.
create table if not exists whale_flows (
  id uuid primary key default gen_random_uuid(),
  wallet text not null,
  symbol text,
  chain text not null,
  ts timestamptz not null,
  side text,                        -- buy | sell | unknown
  amount_usd numeric,
  token_amount numeric,
  tx_signature text,
  raw jsonb,
  created_at timestamptz default now()
);

create index if not exists whale_flows_wallet_ts on whale_flows (wallet, ts desc);
create index if not exists whale_flows_symbol_ts on whale_flows (symbol, ts desc);

-- Per-wallet rollup so a feature can ask "is this wallet net-buying?" without
-- scanning the raw flow table every time. Rebuilt incrementally by the collector.
create table if not exists whale_profiles (
  wallet text primary key,
  chain text not null,
  first_seen timestamptz,
  last_seen timestamptz,
  trades integer default 0,
  net_usd numeric default 0,        -- signed: net selling is negative
  tokens_seen integer default 0,
  updated_at timestamptz default now()
);

-- Kronos sidecar forecasts. One row per prediction request so realized
-- outcomes can be joined later for fine-tuning, reranking and calibration.
create table if not exists kronos_calls (
  id uuid primary key default gen_random_uuid(),
  device_id text,
  symbol text,
  horizon integer,
  sample_count integer,
  model_version text,
  probability_up numeric,
  confidence numeric,
  signal text,
  entry_price numeric,
  target_price numeric,
  raw jsonb,
  realized_return_pct numeric,   -- filled in by the settlement sweep
  settled_at timestamptz,
  created_at timestamptz default now()
);

create index if not exists kronos_calls_symbol_ts on kronos_calls (symbol, created_at desc);

-- ── Signals and market flow ─────────────────────────────────────────────────
-- Identity is `device_id` everywhere. A Telegram user is 'tg:<user id>', a value
-- only issued after Telegram's signature has been verified.

create table if not exists app_state (
  key text primary key,
  value jsonb,
  updated_at timestamptz default now()
);

create table if not exists signal_sources (
  id uuid primary key default gen_random_uuid(),
  device_id text not null,
  source_type text not null check (source_type in ('channel', 'group')),
  source_ref text not null,              -- channel name or group id
  source_name text not null,
  is_active boolean not null default true,
  -- Track record, updated only when a resulting order settles.
  settled_signals integer not null default 0,
  winning_signals integer not null default 0,
  total_pnl_pct numeric not null default 0,
  last_polled_at timestamptz,
  last_error text,
  created_at timestamptz default now(),
  unique (device_id, source_type, source_ref)
);
-- A user's own rules for one source. Empty means their general rules for tips apply.
alter table signal_sources add column if not exists auto_trade boolean;
alter table signal_sources add column if not exists max_position_usd numeric check (max_position_usd > 0);
create index if not exists signal_sources_ref_idx on signal_sources (source_type, source_ref) where is_active;

create table if not exists raw_signals (
  id uuid primary key default gen_random_uuid(),
  device_id text not null,
  source_id uuid references signal_sources (id) on delete set null,
  source_type text not null,
  dedupe_key text not null,
  raw_text text not null,
  posted_at timestamptz,
  created_at timestamptz default now(),
  unique (device_id, dedupe_key)
);

create table if not exists ai_signals (
  id uuid primary key default gen_random_uuid(),
  device_id text not null,
  raw_signal_id uuid references raw_signals (id) on delete set null,
  source_id uuid references signal_sources (id) on delete set null,
  source_type text not null,
  kind text not null,                    -- trade | whale | news | none
  symbol text,
  side text check (side in ('buy', 'sell')),
  confidence numeric not null default 0 check (confidence between 0 and 1),
  structured jsonb not null,             -- the full interpreted signal
  parser text not null,                  -- rules | llm | flow
  status text not null default 'new',    -- new | executing | executed | proposed | blocked | ignored
  status_reason text,
  order_id uuid,
  latency_ms integer,                    -- message received to decision made
  posted_at timestamptz,
  created_at timestamptz default now()
);
create index if not exists ai_signals_device_idx on ai_signals (device_id, created_at desc);

-- Facts about the market, not about a user, so not device-scoped.
create table if not exists money_movements (
  id uuid primary key default gen_random_uuid(),
  kind text not null,                    -- cex_trade | cex_spike | dex_spike | whale_transfer
  symbol text not null,
  chain text not null,
  side text not null,                    -- buy | sell | inflow | outflow | transfer
  amount_usd numeric not null,
  token_amount numeric,
  tx_hash text not null,
  from_address text,
  to_address text,
  source text not null,                  -- binance | dexscreener | helius | ethereum
  detail jsonb,
  ts timestamptz not null,
  created_at timestamptz default now(),
  unique (source, tx_hash)
);
create index if not exists money_movements_ts on money_movements (ts desc);
create index if not exists money_movements_symbol_ts on money_movements (symbol, ts desc);

-- ── Strategies that learn ────────────────────────────────────────────────────
-- One row per version of a strategy. A new version trades on paper beside the
-- one in use, and replaces it only by doing better.
create table if not exists strategy_versions (
  id uuid primary key default gen_random_uuid(),
  strategy text not null,                -- trend | breakout | dip | surge | onchain
  status text not null check (status in ('active', 'testing', 'retired')),
  source text not null default 'built',  -- built | imported
  params jsonb not null,
  model jsonb,                           -- trained weights
  onnx text,                             -- the same model as an ONNX file, base64
  threshold numeric not null default 0,  -- trades the model scores below this are skipped
  backtest jsonb,                        -- results on history held back from training
  activated_at timestamptz,
  retired_at timestamptz,
  created_at timestamptz default now()
);
-- At most one version in use, and one on trial, per strategy.
create unique index if not exists strategy_versions_active on strategy_versions (strategy) where status = 'active';
create unique index if not exists strategy_versions_testing on strategy_versions (strategy) where status = 'testing';

-- Shared by everyone, so not device-scoped. A user's own trades are in `orders`.
create table if not exists lab_trades (
  id uuid primary key default gen_random_uuid(),
  strategy text not null,
  version_id uuid not null references strategy_versions (id) on delete cascade,
  symbol text not null,
  chain text not null,
  token_mint text,
  venue text not null,                   -- cex | dex
  entry_price numeric not null,
  stop_loss numeric,
  take_profit numeric,
  probability numeric,                   -- the model's chance of a win
  features jsonb,
  evidence jsonb,                        -- what the big money was doing at the time
  skipped_reason text,                   -- set when big-money evidence blocked it
  status text not null default 'open' check (status in ('open', 'settled')),
  exit_price numeric,
  exit_reason text,
  return_pct numeric,                    -- after trading costs
  bar_at timestamptz not null,
  opened_at timestamptz not null default now(),
  due_at timestamptz not null,
  settled_at timestamptz,
  created_at timestamptz default now(),
  unique (version_id, symbol, chain, bar_at)
);
create index if not exists lab_trades_status on lab_trades (status, opened_at desc);
create index if not exists lab_trades_version on lab_trades (version_id, status, opened_at desc);

alter table strategy_versions enable row level security;
alter table lab_trades        enable row level security;
alter table app_state       enable row level security;
alter table signal_sources  enable row level security;
alter table raw_signals     enable row level security;
alter table ai_signals      enable row level security;
alter table money_movements enable row level security;
alter table dex_snapshots   enable row level security;
alter table whale_flows     enable row level security;
alter table whale_profiles  enable row level security;
alter table kronos_calls    enable row level security;

-- ── Columns the app writes that earlier versions of this file lacked ────────
-- PostgREST rejects a whole insert when one column is unknown, so each of these
-- was a feature that worked against the local JSON store and failed on Supabase.
alter table watchlist add column if not exists address text;
alter table watchlist add column if not exists pair_address text;
alter table watchlist add column if not exists dex text;
-- The user picked this coin for the AI to trade, rather than only following it.
alter table watchlist add column if not exists trade boolean not null default false;

alter table orders add column if not exists amount numeric;
alter table orders add column if not exists exchange_id text;
alter table orders add column if not exists model_basis text;
alter table orders add column if not exists signal_id uuid;
alter table orders add column if not exists source_id uuid;
-- On-chain positions: the exact coin, the exact amount held, and the sale.
alter table orders add column if not exists token_mint text;
alter table orders add column if not exists qty_raw text;
alter table orders add column if not exists exit_tx text;
alter table orders add column if not exists closing_at timestamptz;
-- Which strategy chose the trade, and which practice pick it was copied from.
alter table orders add column if not exists strategy text;
alter table orders add column if not exists lab_trade_id uuid;
create index if not exists orders_practice_open on orders (created_at) where status = 'filled_paper';
-- One pick is copied into an account once, even if two runs overlap.
create unique index if not exists orders_one_copy on orders (device_id, lab_trade_id, mode) where lab_trade_id is not null and status not in ('blocked', 'queued_live');
create index if not exists orders_onchain_open on orders (status) where mode = 'live' and venue = 'dex';
create index if not exists orders_signal_idx on orders (signal_id) where signal_id is not null;

alter table proposals add column if not exists token_mint text;
alter table proposals add column if not exists chain text;
alter table proposals add column if not exists plan jsonb;

alter table dex_snapshots add column if not exists address text;
alter table dex_snapshots add column if not exists buys_1h integer;
alter table dex_snapshots add column if not exists sells_1h integer;

-- What would have happened had a tip been followed. Filled in two days later.
alter table ai_signals add column if not exists judged boolean not null default false;
alter table ai_signals add column if not exists outcome_return numeric;
create index if not exists ai_signals_unjudged on ai_signals (created_at) where not judged and kind = 'trade';

-- ── Databases created from the short-lived chat_id version of this file ─────
do $$
declare t text;
begin
  foreach t in array array['watchlist', 'orders', 'research_logs', 'device_settings', 'paper_calls'] loop
    if exists (select 1 from information_schema.columns
               where table_schema = 'public' and table_name = t and column_name = 'chat_id') then
      execute format('update %I set device_id = chat_id where device_id is null', t);
      execute format('alter table %I alter column chat_id drop not null', t);
      execute format('alter table %I alter column device_id set not null', t);
    end if;
  end loop;
end $$;

create unique index if not exists device_settings_device_key on device_settings (device_id);

-- Introductions each user has finished. Columns rather than keys inside
-- `settings`, so finishing the tour can never overwrite a trading setting.
-- `rev` counts saves, so two edits at once cannot undo each other.
alter table device_settings add column if not exists rev integer not null default 0;
alter table device_settings add column if not exists welcomed_at timestamptz;
alter table device_settings add column if not exists toured_at timestamptz;
alter table device_settings add column if not exists setup_hidden_at timestamptz;

-- The same ticker exists on several chains, so identity is chain + symbol.
alter table watchlist drop constraint if exists watchlist_device_id_symbol_key;
alter table watchlist drop constraint if exists watchlist_chat_id_symbol_key;
create unique index if not exists watchlist_device_symbol_chain
  on watchlist (device_id, symbol, coalesce(chain, ''));

-- ── What the admin did, and when ────────────────────────────────────────────
create table if not exists admin_log (
  id         uuid primary key default gen_random_uuid(),
  admin      text not null,
  action     text not null,
  target     text,
  detail     jsonb,
  created_at timestamptz not null default now()
);
create index if not exists admin_log_created on admin_log (created_at desc);
alter table admin_log enable row level security;

-- The admin area lists trades across all users, newest first.
create index if not exists orders_created_idx on orders (created_at desc);
