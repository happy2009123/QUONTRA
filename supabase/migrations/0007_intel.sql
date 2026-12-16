-- ============================================================
-- 0007_intel: autonomous intelligence loop persistence
-- intel_runs      - every analysis (goal, regime, full decision)
-- intel_outcomes  - measured outcomes for monitored theses
-- execution_audit - every order the safety guard evaluated
-- ============================================================

create table if not exists public.intel_runs (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  market text not null,
  symbol text not null,
  timeframe text not null,
  goal text not null default '',
  regime text not null default 'unknown',
  decision jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists intel_runs_user_idx
  on public.intel_runs (user_id, created_at desc);

alter table public.intel_runs enable row level security;

create policy "intel_runs_all_own" on public.intel_runs
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ------------------------------------------------------------

create table if not exists public.intel_outcomes (
  id uuid primary key default gen_random_uuid(),
  run_id uuid,
  user_id uuid references auth.users(id) on delete cascade,
  market text not null,
  symbol text not null,
  timeframe text,
  status text not null check (status in ('target_hit', 'invalidated', 'open', 'no_thesis')),
  pnl_pct numeric not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists intel_outcomes_user_idx
  on public.intel_outcomes (user_id, created_at desc);

alter table public.intel_outcomes enable row level security;

create policy "intel_outcomes_all_own" on public.intel_outcomes
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ------------------------------------------------------------

create table if not exists public.execution_audit (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  allowed boolean not null,
  reason text not null default '',
  "order" jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists execution_audit_user_idx
  on public.execution_audit (user_id, created_at desc);

alter table public.execution_audit enable row level security;

create policy "execution_audit_all_own" on public.execution_audit
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
