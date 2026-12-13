begin;
create or replace function public.record_popup_sms_consent(p_token uuid, p_phone text, p_meta jsonb)
returns boolean language plpgsql security invoker set search_path = public as $$
declare
  contact uuid;
  recorded timestamptz := now();
begin
  if nullif(trim(p_meta->>'sms_consent_text'), '') is null then
    raise exception 'Consent wording required';
  end if;
  update public.email_contacts set phone=p_phone, phone_added_at=recorded,
    consent_sms_at=recorded, updated_at=recorded
    where token=p_token returning id into contact;
  if not found then return false; end if;
  insert into public.email_contact_events(contact_id,type,meta,created_at)
    values(contact,'phone_added',p_meta,recorded);
  return true;
end;
$$;

create or replace function public.admin_campaign_coverage(p_start timestamptz, p_end timestamptz)
returns jsonb language sql stable security invoker set search_path = public set statement_timeout = '5s' as $$
  with views as (
    select nullif(trim(utm_source),'') as source, nullif(trim(utm_medium),'') as medium,
      nullif(trim(utm_campaign),'') as campaign
    from public.site_events where created_at >= p_start and created_at < p_end
      and excluded is false and event_type='page_view'
  )
  select jsonb_build_object(
    'views',count(*),
    'tagged',count(*) filter(where coalesce(source,medium,campaign) is not null),
    'complete',count(*) filter(where source is not null and medium is not null and campaign is not null),
    'campaigns',coalesce((select jsonb_agg(t) from (
      select source,medium,campaign,count(*) as views from views
      where coalesce(source,medium,campaign) is not null
      group by 1,2,3 order by count(*) desc,1,2,3 limit 12
    ) t),'[]'::jsonb)
  ) from views;
$$;
revoke all on function public.record_popup_sms_consent(uuid,text,jsonb), public.admin_campaign_coverage(timestamptz,timestamptz) from public, anon, authenticated;
grant execute on function public.record_popup_sms_consent(uuid,text,jsonb), public.admin_campaign_coverage(timestamptz,timestamptz) to service_role;
notify pgrst, 'reload schema';
commit;
