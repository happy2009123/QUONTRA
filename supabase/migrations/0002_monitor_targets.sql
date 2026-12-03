-- ============================================================
-- persistent signal-monitor targets (survive backend restarts)
-- ============================================================
create table if not exists public.monitor_targets (
  user_id uuid not null references auth.users(id) on delete cascade,
  market text not null check (market in ('crypto', 'india', 'forex')),
  symbol text not null,
  strategy_key text not null,
  timeframe text not null,
  params jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  primary key (user_id, market, symbol, strategy_key, timeframe)
);

alter table public.monitor_targets enable row level security;
create policy "monitor_targets_all_own" on public.monitor_targets
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
