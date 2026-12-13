-- ============================================================
-- 0004: widen every market CHECK constraint to include 'indices'
-- (world stock-market indices market, added 2026-12-13)
--
-- Idempotent and order-independent:
--   * safe to run multiple times
--   * skips tables that do not exist yet (run 0003_engagement.sql
--     first to create price_alerts / activity_feed)
-- ============================================================

create or replace function public._quontra_widen_market_check(tbl text)
returns void
language plpgsql
as $$
declare
  cname text;
begin
  if to_regclass('public.' || tbl) is null then
    return; -- table not created yet (0003 pending)
  end if;
  -- drop every existing CHECK that mentions market (PK/unique are contype 'p'/'u'
  -- and are never matched here)
  for cname in
    select conname
      from pg_constraint
     where conrelid = ('public.' || tbl)::regclass
       and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%market%'
  loop
    execute format('alter table public.%I drop constraint %I', tbl, cname);
  end loop;
  execute format(
    'alter table public.%I add constraint %I check (market in (''crypto'',''india'',''forex'',''indices''))',
    tbl, tbl || '_market_check'
  );
end;
$$;

select public._quontra_widen_market_check('watchlist_items');
select public._quontra_widen_market_check('signals');
select public._quontra_widen_market_check('paper_positions');
select public._quontra_widen_market_check('paper_orders');
select public._quontra_widen_market_check('monitor_targets');
select public._quontra_widen_market_check('price_alerts');

drop function public._quontra_widen_market_check(text);
