begin;
-- Add only bounded review-management RPCs; do not alter existing review rows,
-- public projections, permissions, or the single-row moderation implementation.
create function public.admin_store_review_selection(p_status text,p_query text,p_limit integer)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog set statement_timeout='10s' as $$
declare v_result jsonb; v_query text:=lower(btrim(coalesce(p_query,'')));
begin
 if p_status is null or p_status not in ('all','draft','published','archived') then raise exception 'Invalid review filter'; end if;
 if length(v_query)>160 or p_limit is null or p_limit not between 1 and 20000 then raise exception 'Invalid review selection bounds'; end if;
 with matched as materialized (
  select id,status,created_at from public.store_reviews
  where (p_status='all' or status=p_status)
   and (v_query='' or strpos(lower(display_name||' '||review_text||' '||source),v_query)>0)
 ), chosen as (
  select id,status,created_at from matched order by created_at desc,id desc limit p_limit
 )
 select jsonb_build_object(
  'rows',coalesce((select jsonb_agg(jsonb_build_object('id',id,'status',status) order by created_at desc,id desc) from chosen),'[]'),
  'matched_count',(select count(*) from matched),
  'truncated',(select count(*)>p_limit from matched)
 ) into v_result;
 return v_result;
end $$;

create function public.admin_store_review_bulk_status(p_targets jsonb,p_status text,p_reason text,p_attested boolean,p_actor text)
returns jsonb language plpgsql security definer set search_path=pg_catalog set statement_timeout='20s' as $$
declare v_target jsonb; v_id uuid; v_expected text; v_current text; v_consent boolean;
 v_evidence text; v_source text; v_result jsonb:='[]'; v_reason text:=btrim(coalesce(p_reason,''));
begin
 -- Validate the complete request before touching any row. A selection must
 -- consist of explicit distinct IDs plus the observed status for each ID.
 if jsonb_typeof(p_targets) is distinct from 'array' then raise exception 'Invalid review targets'; end if;
 if jsonb_array_length(p_targets) not between 1 and 100 then raise exception 'Select between 1 and 100 reviews per request'; end if;
 if p_status is null or p_status not in ('draft','published','archived') then raise exception 'Invalid review status'; end if;
 if length(btrim(coalesce(p_actor,''))) not between 1 and 300 or length(v_reason) not between 1 and 500 then raise exception 'Actor and reason required'; end if;
 if p_status='published' and p_attested is distinct from true then raise exception 'Review authenticity and consent attestation required'; end if;
 if p_status in ('draft','archived') and lower(v_reason) !~ '^(consent withdrawn|privacy|duplicate|fraud/spam|irrelevant|policy violation):[[:space:]]*[^[:space:]]' then
  raise exception 'Removal reason must be unrelated to review rating or sentiment';
 end if;
 for v_target in select value from jsonb_array_elements(p_targets) loop
  if jsonb_typeof(v_target) is distinct from 'object' or
     jsonb_typeof(v_target->'id') is distinct from 'string' or
     jsonb_typeof(v_target->'status') is distinct from 'string' or
     (v_target->>'id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' or
     (v_target->>'status') not in ('draft','published','archived') or
     (select count(*) from jsonb_object_keys(v_target))<>2 then raise exception 'Invalid review target'; end if;
 end loop;
 if (select count(distinct (value->>'id')::uuid) from jsonb_array_elements(p_targets))<>jsonb_array_length(p_targets) then
  raise exception 'Duplicate review target';
 end if;
 if p_status='draft' and exists(select 1 from jsonb_array_elements(p_targets) where value->>'status'='published')
  and lower(v_reason) !~ '^(consent withdrawn|privacy|duplicate|fraud/spam|irrelevant|policy violation):[[:space:]]*[^[:space:]]' then
  raise exception 'Removal reason must be unrelated to review rating or sentiment';
 end if;
 -- Consistent acquisition order avoids circular locks across bulk requests.
 -- Each per-row block is a subtransaction: a failed change cannot leave a
 -- modified status without its original single-row audit entry.
 for v_target in select value from jsonb_array_elements(p_targets) order by (value->>'id')::uuid loop
  v_id:=(v_target->>'id')::uuid; v_expected:=v_target->>'status';
  begin
   select status,consent,consent_evidence,source into v_current,v_consent,v_evidence,v_source
    from public.store_reviews where id=v_id for update;
   if not found then
    v_result:=v_result||jsonb_build_array(jsonb_build_object('id',v_id,'outcome','skipped','message','Review no longer exists'));
   elsif v_current<>v_expected then
    v_result:=v_result||jsonb_build_array(jsonb_build_object('id',v_id,'outcome','skipped','message','Review status changed since selection'));
   elsif v_current=p_status then
    v_result:=v_result||jsonb_build_array(jsonb_build_object('id',v_id,'outcome','skipped','message','Review already has requested status'));
   elsif p_status='published' and (v_current<>'draft' or not v_consent or btrim(v_evidence)='' or btrim(v_source)='') then
    v_result:=v_result||jsonb_build_array(jsonb_build_object('id',v_id,'outcome','failed','message','Publish requires a consented draft with provenance'));
   else
    perform public.admin_store_review_status(v_id,p_status,case when p_status='published' then 'Bulk publish attested: authenticity, verified source, display consent. '||v_reason else v_reason end,p_actor);
    v_result:=v_result||jsonb_build_array(jsonb_build_object('id',v_id,'outcome','changed','message','Review status updated'));
   end if;
  exception when others then
    v_result:=v_result||jsonb_build_array(jsonb_build_object('id',v_id,'outcome','failed','message','Review status could not be updated'));
  end;
 end loop;
 return v_result;
end $$;
revoke all on function public.admin_store_review_selection(text,text,integer),public.admin_store_review_bulk_status(jsonb,text,text,boolean,text) from public,anon,authenticated,service_role;
grant execute on function public.admin_store_review_selection(text,text,integer),public.admin_store_review_bulk_status(jsonb,text,text,boolean,text) to service_role;
notify pgrst,'reload schema';
commit;