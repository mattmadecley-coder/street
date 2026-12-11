-- The analytics roll-up functions are small queries over a narrow table. PostgreSQL's JIT compiler (on by default) decides
-- from the planner's cost estimate that they are expensive and compiles them first. That costs about 1.7 s on an idle
-- server (2.6 s versus 0.9 s with it off, measured) and much more when the 2-CPU host is busy, which pushed some first
-- loads of the 30-day Discovery and Bag & checkout tabs past the API role's 8 s statement cap (the page then retried once).
-- Turn JIT off for these functions only. This does not change the global setting, the API timeout, who can call them,
-- or any result. Safe to apply more than once.
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (
        'analytics_discovery_summary', 'analytics_catalog_summary', 'analytics_commerce_summary',
        'analytics_overview_funnel', 'analytics_audience_mix', 'analytics_audience_summary',
        'analytics_range_summary', 'analytics_human_visitors', 'analytics_component_other'
      )
  loop
    execute format('alter function %s set jit = off', r.sig);
  end loop;
end $$;

notify pgrst, 'reload schema';
