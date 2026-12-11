-- The database role PostgREST uses cancels statements after 8 seconds. The roll-up functions are fast once warm but a
-- cold 30/90-day run can pass 8 s, which made the page silently fall back to capped raw events (truncation banner).
-- Give each roll-up function its own 30 s ceiling. Safe to apply more than once. Does not change who can call them.
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('analytics_discovery_summary', 'analytics_overview_funnel', 'analytics_audience_summary', 'analytics_audience_mix', 'analytics_range_summary')
  loop
    execute format('alter function %s set statement_timeout = %L', r.sig, '30s');
  end loop;
end $$;