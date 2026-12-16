-- ============================================================
-- 0006_alerts_v2 — 13 alert conditions, re-arm with cooldown
-- ============================================================
-- Adds evaluation state for the expanded condition set:
--   params            per-condition settings (period, fast/slow/signal)
--   cooldown_minutes  minimum minutes between re-fires (default 60)
--   last_fired_at     re-arm clock (backfilled from triggered_at)
--   last_price        previous tick price for cross detection
--   fire_count        how many times the alert has fired
-- ============================================================

alter table public.price_alerts
  add column if not exists params jsonb not null default '{}'::jsonb,
  add column if not exists cooldown_minutes integer not null default 60,
  add column if not exists last_fired_at timestamptz,
  add column if not exists last_price numeric,
  add column if not exists fire_count integer not null default 0;

-- widen condition check: above/below + 11 new conditions
alter table public.price_alerts
  drop constraint if exists price_alerts_condition_check;

alter table public.price_alerts
  add constraint price_alerts_condition_check check (
    condition in (
      'above', 'below', 'crosses_above', 'crosses_below',
      'pct_change_up', 'pct_change_down',
      'rsi_above', 'rsi_below',
      'macd_bullish', 'macd_bearish',
      'sma_cross_above', 'sma_cross_below',
      'volume_spike'
    )
  );

-- already-triggered rows start their re-arm clock from the original fire time
update public.price_alerts
  set last_fired_at = triggered_at
  where status = 'triggered' and last_fired_at is null and triggered_at is not null;

comment on column public.price_alerts.params is 'Per-condition settings: {period}, {fast,slow,signal}.';
comment on column public.price_alerts.cooldown_minutes is 'Minimum minutes between re-fires after the alert re-arms.';
comment on column public.price_alerts.last_price is 'Previous tick price — used by cross_* conditions.';
