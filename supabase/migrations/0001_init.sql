-- QUONTRA initial schema + Row Level Security
-- Every user-owned table is isolated per auth.uid().

create extension if not exists "pgcrypto";

-- ============================================================
-- profiles
-- ============================================================
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Trader',
  preferences jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

create policy "profiles_select_own" on public.profiles
  for select using (auth.uid() = id);
create policy "profiles_insert_own" on public.profiles
  for insert with check (auth.uid() = id);
create policy "profiles_update_own" on public.profiles
  for update using (auth.uid() = id);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'display_name', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  insert into public.paper_accounts (user_id)
  values (new.id)
  on conflict (user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ============================================================
-- watchlists
-- ============================================================
create table if not exists public.watchlist_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  market text not null check (market in ('crypto','india','forex')),
  symbol text not null,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  unique (user_id, symbol)
);

alter table public.watchlist_items enable row level security;
create policy "watchlist_all_own" on public.watchlist_items
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ============================================================
-- saved strategies (user configs / custom strategies)
-- ============================================================
create table if not exists public.saved_strategies (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  category text not null default 'Custom Strategy',
  strategy_key text not null,
  params jsonb not null default '{}'::jsonb,
  timeframes text[] not null default array['1h'],
  is_active boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.saved_strategies enable row level security;
create policy "saved_strategies_all_own" on public.saved_strategies
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ============================================================
-- signals
-- ============================================================
create table if not exists public.signals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  market text not null check (market in ('crypto','india','forex')),
  symbol text not null,
  strategy_key text not null,
  strategy_name text not null,
  direction text not null check (direction in ('BUY','SELL','HOLD','NO TRADE')),
  timeframe text not null,
  entry numeric,
  stop_loss numeric,
  targets numeric[] not null default array[]::numeric[],
  risk_reward numeric,
  confidence int not null default 0 check (confidence between 0 and 100),
  explanation text not null default '',
  invalidation text not null default '',
  conditions_met jsonb not null default '[]'::jsonb,
  conditions_failed jsonb not null default '[]'::jsonb,
  status text not null default 'active' check (status in ('active','triggered','invalidated','expired')),
  dedupe_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists signals_user_created_idx on public.signals (user_id, created_at desc);
create unique index if not exists signals_dedupe_idx
  on public.signals (user_id, symbol, strategy_key, timeframe, dedupe_key)
  where dedupe_key is not null;

alter table public.signals enable row level security;
create policy "signals_all_own" on public.signals
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ============================================================
-- paper trading
-- ============================================================
create table if not exists public.paper_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  balance numeric not null default 100000,
  starting_balance numeric not null default 100000,
  realized_pnl numeric not null default 0,
  updated_at timestamptz not null default now()
);

alter table public.paper_accounts enable row level security;
create policy "paper_accounts_all_own" on public.paper_accounts
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create table if not exists public.paper_positions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  market text not null check (market in ('crypto','india','forex')),
  symbol text not null,
  side text not null check (side in ('long','short')),
  quantity numeric not null check (quantity > 0),
  entry_price numeric not null check (entry_price > 0),
  stop_loss numeric,
  take_profit numeric,
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  exit_price numeric,
  realized_pnl numeric
);

create index if not exists paper_positions_open_idx
  on public.paper_positions (user_id) where closed_at is null;

alter table public.paper_positions enable row level security;
create policy "paper_positions_all_own" on public.paper_positions
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create table if not exists public.paper_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  idempotency_key text not null,
  market text not null check (market in ('crypto','india','forex')),
  symbol text not null,
  side text not null check (side in ('buy','sell')),
  type text not null default 'market' check (type in ('market','limit')),
  quantity numeric not null check (quantity > 0),
  price numeric,
  status text not null default 'filled' check (status in ('filled','pending','rejected')),
  reason text,
  created_at timestamptz not null default now(),
  unique (user_id, idempotency_key)
);

alter table public.paper_orders enable row level security;
create policy "paper_orders_all_own" on public.paper_orders
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ============================================================
-- backtest runs
-- ============================================================
create table if not exists public.backtest_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  market text not null,
  symbol text not null,
  strategy_key text not null,
  timeframe text not null,
  params jsonb not null default '{}'::jsonb,
  result jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists backtest_runs_user_idx on public.backtest_runs (user_id, created_at desc);

alter table public.backtest_runs enable row level security;
create policy "backtest_runs_all_own" on public.backtest_runs
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ============================================================
-- notifications / settings
-- ============================================================
create table if not exists public.notification_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null,
  title text not null,
  body text not null default '',
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists notification_events_user_idx
  on public.notification_events (user_id, created_at desc);

alter table public.notification_events enable row level security;
create policy "notifications_all_own" on public.notification_events
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
