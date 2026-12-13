begin;
create or replace function public.discovery_order_counts(p_start timestamptz, p_end timestamptz)
returns jsonb language sql stable security invoker set search_path = public set statement_timeout = '10s' as $$
  with visits as (
    select session_id, min(created_at) filter (where event_type='product_impression') as seen,
      min(created_at) filter (where event_type='add_to_cart') as added,
      min(created_at) filter (where event_type='checkout_started') as started
    from public.site_events
    where created_at >= p_start and created_at < p_end and excluded is false
      and event_type in ('product_impression','add_to_cart','checkout_started')
      and nullif(session_id,'') is not null
    group by session_id
  ), paid as (
    select o.session_id, o.id, o.paid_at
    from public.orders o
    where o.is_test is false and o.paid_at >= p_start and o.paid_at < p_end
  )
  select jsonb_build_object(
    'added', (select count(*) from visits where added is not null),
    'started', (select count(*) from visits where started is not null),
    'orders', (select count(*) from paid),
    'seen', (select count(*) from visits where seen is not null),
    'converted', (select count(distinct p.session_id) from paid p join visits v using(session_id) where v.seen <= p.paid_at)
  );
$$;
revoke all on function public.discovery_order_counts(timestamptz,timestamptz) from public, anon, authenticated;
grant execute on function public.discovery_order_counts(timestamptz,timestamptz) to service_role;
notify pgrst, 'reload schema';
select public.discovery_order_counts(now()-interval '1 day', now());
commit;
