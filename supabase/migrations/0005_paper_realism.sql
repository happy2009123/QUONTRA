-- ============================================================
-- 0005_paper_realism: commissions, slippage, resting limit
-- orders, expiry and per-position margin tracking.
-- ============================================================

-- orders: fill costs, resting orders, expiry, SL/TP preserved on limits
alter table public.paper_orders
  add column if not exists commission numeric not null default 0,
  add column if not exists slippage_applied numeric not null default 0,
  add column if not exists expires_at timestamptz,
  add column if not exists stop_loss numeric,
  add column if not exists take_profit numeric;

-- allow resting ('open') and expired limit orders
alter table public.paper_orders drop constraint if exists paper_orders_status_check;
alter table public.paper_orders
  add constraint paper_orders_status_check
  check (status in ('filled', 'pending', 'open', 'expired', 'rejected'));

create index if not exists paper_orders_open_idx
  on public.paper_orders (status) where status in ('open', 'pending');

-- positions: margin held until exit + entry commission carried to close
alter table public.paper_positions
  add column if not exists margin_held numeric not null default 0,
  add column if not exists commission_paid numeric not null default 0;
