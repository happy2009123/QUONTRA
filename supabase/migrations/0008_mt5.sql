-- ============================================================
-- 0008_mt5: MetaTrader 5 integration (SIGNAL-ONLY)
-- No execution tables exist on purpose: QUONTRA never places,
-- modifies or closes orders. Trades below are user-confirmed
-- records of manual activity in the user's own terminal.
-- Broker passwords are never stored.
-- ============================================================

create table if not exists public.mt5_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  terminal_path text,
  account_server text,
  account_login_masked text,
  status text not null default 'unknown',
  last_seen_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.mt5_connections enable row level security;

create policy "mt5_connections_all_own" on public.mt5_connections
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ------------------------------------------------------------
-- broker instrument cache (global read)
-- ------------------------------------------------------------
create table if not exists public.mt5_instruments (
  symbol text primary key,
  display text not null default '',
  path text not null default '',
  visible boolean not null default false,
  updated_at timestamptz not null default now()
);

alter table public.mt5_instruments enable row level security;

create policy "mt5_instruments_read" on public.mt5_instruments
  for select using (true);

-- ------------------------------------------------------------
-- broker candle cache (optional; global read)
-- ------------------------------------------------------------
create table if not exists public.mt5_candles (
  id bigint generated always as identity primary key,
  symbol text not null,
  timeframe text not null,
  open_time timestamptz not null,
  open numeric not null,
  high numeric not null,
  low numeric not null,
  close numeric not null,
  volume numeric not null default 0,
  created_at timestamptz not null default now(),
  unique (symbol, timeframe, open_time)
);

alter table public.mt5_candles enable row level security;

create policy "mt5_candles_read" on public.mt5_candles
  for select using (true);

-- ------------------------------------------------------------
-- generated signals (user-owned)
-- ------------------------------------------------------------
create table if not exists public.mt5_signals (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  instrument text not null,
  direction text not null check (direction in ('BUY', 'SELL', 'HOLD')),
  timeframe text not null,
  strategy text not null default '',
  confidence int not null default 0 check (confidence between 0 and 100),
  status text not null default 'active'
    check (status in ('active', 'expired', 'invalidated', 'cancelled', 'executed', 'closed')),
  payload jsonb not null default '{}'::jsonb,
  expires_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists mt5_signals_user_idx
  on public.mt5_signals (user_id, created_at desc);

alter table public.mt5_signals enable row level security;

create policy "mt5_signals_all_own" on public.mt5_signals
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ------------------------------------------------------------
-- signal lifecycle events (audit trail, user-owned)
-- ------------------------------------------------------------
create table if not exists public.mt5_signal_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  signal_id uuid not null,
  event text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists mt5_signal_events_user_idx
  on public.mt5_signal_events (user_id, created_at desc);

alter table public.mt5_signal_events enable row level security;

create policy "mt5_signal_events_all_own" on public.mt5_signal_events
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ------------------------------------------------------------
-- user-confirmed manual trades (never placed by QUONTRA)
-- ------------------------------------------------------------
create table if not exists public.mt5_trades (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  signal_id uuid,
  symbol text not null,
  direction text not null,
  entry_price numeric not null,
  exit_price numeric not null,
  pnl_pct numeric not null default 0,
  exit_reason text not null default 'manual',
  created_at timestamptz not null default now()
);

create index if not exists mt5_trades_user_idx
  on public.mt5_trades (user_id, created_at desc);

alter table public.mt5_trades enable row level security;

create policy "mt5_trades_all_own" on public.mt5_trades
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ------------------------------------------------------------
-- analysis audit log (user-owned)
-- ------------------------------------------------------------
create table if not exists public.mt5_audit (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  action text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists mt5_audit_user_idx
  on public.mt5_audit (user_id, created_at desc);

alter table public.mt5_audit enable row level security;

create policy "mt5_audit_all_own" on public.mt5_audit
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
