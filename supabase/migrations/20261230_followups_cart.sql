begin;

alter table public.customers
  add column if not exists cart_items jsonb not null default '[]'::jsonb,
  add column if not exists cart_revision integer not null default 0;

-- Apply eligibility before limiting a batch so already sent orders cannot block the queue.
create or replace view public.due_order_followups with (security_invoker = true) as
select o.id, o.email, c.token, o.placed_at, p.last_shipped,
  case when o.status = 'pending' then 'checkout_reminder' else 'check_in' end as mail_kind
from public.orders o
join public.email_contacts c on lower(c.email) = lower(o.email)
left join lateral (
  select max(b.shipped_at) as last_shipped,
    bool_and(b.shipped_at is not null and b.status in ('shipped','delivered')) as complete
  from public.brand_orders b where b.order_id = o.id and b.status <> 'cancelled'
) p on true
where c.status = 'subscribed' and c.consent_email_at <= now()
  and o.is_test = false and o.stripe_livemode = true
  and (
    (o.status = 'pending' and o.paid_at is null
      and o.placed_at between now() - interval '20 hours' and now() - interval '1 hour'
      and not exists (
        select 1 from public.orders newer where lower(newer.email) = lower(o.email)
          and newer.is_test = false and (newer.paid_at >= o.placed_at or
            (newer.status = 'pending' and (newer.placed_at,newer.id) > (o.placed_at,o.id)))
      ))
    or (o.status = 'paid' and p.complete
      and p.last_shipped between now() - interval '40 days' and now() - interval '10 days')
  )
  and not exists (
    select 1 from public.order_events e where e.order_id = o.id
      and e.detail->>'kind' = case when o.status = 'pending' then 'checkout_reminder' else 'check_in' end
      and (e.kind = 'email_sent' or (e.kind = 'email_not_sent' and e.at > now() - interval '1 hour'))
  );
revoke all on public.due_order_followups from public, anon, authenticated;
grant select on public.due_order_followups to service_role;
notify pgrst, 'reload schema';
commit;
