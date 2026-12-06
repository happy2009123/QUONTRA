-- ============================================================
-- price_alerts
-- ============================================================
create table if not exists public.price_alerts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  market text not null check (market in ('crypto','india','forex')),
  symbol text not null,
  condition text not null check (condition in ('above','below')),
  price numeric not null,
  note text not null default '',
  status text not null default 'active' check (status in ('active','triggered')),
  triggered_at timestamptz,
  triggered_price numeric,
  created_at timestamptz not null default now()
);

alter table public.price_alerts enable row level security;

create policy "price_alerts_all_own" on public.price_alerts
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ============================================================
-- activity_feed
-- -- Global feed visible to all; each row auto-expires after 7 days.
-- ============================================================
create table if not exists public.activity_feed (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('signal','alert','paper','system')),
  market text not null,
  symbol text not null,
  title text not null,
  body text not null default '',
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.activity_feed enable row level security;

create policy "activity_feed_all_read" on public.activity_feed
  for all using (true);

create index if not exists activity_feed_created_idx
  on public.activity_feed (created_at desc);

-- ============================================================
-- profile achievements (stored in preferences jsonb — no new table needed)
-- ============================================================
-- The profiles table already has a `preferences` jsonb column.
-- We only add keys when achievements are first unlocked.
-- Initial default will be preserved since profiles.preferences defaults to '{}'::jsonb.

-- Helper to seed activity_feed on first request if empty
-- (called from the endpoint via a one-time check).

-- Index for quick top-N lookup
create index if not exists activity_feed_kind_market_idx
  on public.activity_feed (kind, market, symbol, created_at desc);

comment on table public.price_alerts is 'User price/signal alerts — triggered when market price crosses threshold.';
comment on table public.activity_feed is 'Global activity feed: signals, alerts, paper fills, system events. Public read.';