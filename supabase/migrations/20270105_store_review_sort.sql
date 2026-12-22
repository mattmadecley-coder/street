begin;
-- Add a read-only sorted endpoint; preserve the original public review RPC.
-- Sorting is global over the same consented published set and never filters
-- reviews by rating or by the presence of a photo.
create function public.public_store_reviews_sorted(
 p_limit integer default 20,p_offset integer default 0,p_sort text default 'photos'
)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog set statement_timeout='5s' as $$
declare v_result jsonb;
begin
 if p_limit is null or p_limit not between 1 and 50 or p_offset is null or p_offset not between 0 and 100000 then
  raise exception 'Invalid review page bounds';
 end if;
 if p_sort is null or p_sort not in ('photos','newest','highest','lowest') then
  raise exception 'Invalid review sort';
 end if;
 with visible as materialized (
  select r.id,r.display_name,r.rating,r.review_text,r.review_date,r.items,
    exists(select 1 from public.store_review_photos p where p.review_id=r.id and p.archived_at is null and btrim(p.consent_evidence)<>'') has_photo
  from public.store_reviews r
  where r.status='published' and r.consent and btrim(r.consent_evidence)<>''
 ), ordered as (
  select v.*,row_number() over (order by
   case when p_sort='photos' then v.has_photo end desc nulls last,
   case when p_sort='highest' then v.rating end desc nulls last,
   case when p_sort='lowest' then v.rating end asc nulls last,
   v.review_date desc,v.id desc
  ) position from visible v
 ), page as (
  select * from ordered order by position limit p_limit offset p_offset
 )
 select jsonb_build_object(
  'reviews',coalesce((select jsonb_agg(jsonb_build_object(
    'id',v.id,'display_name',v.display_name,'rating',v.rating,
    'review_text',v.review_text,'review_date',v.review_date,
    'items',coalesce((select jsonb_agg(jsonb_build_object('name',i.value->>'name','quantity',i.value->'quantity') order by i.ordinality)
      from jsonb_array_elements(v.items) with ordinality i(value,ordinality)),'[]'),
    'photo_ids',coalesce((select jsonb_agg(p.id order by p.created_at,p.id) from public.store_review_photos p
      where p.review_id=v.id and p.archived_at is null and btrim(p.consent_evidence)<>''),'[]')
   ) order by v.position) from page v),'[]'),
  'review_count',(select count(*) from visible),
  'average_rating',(select round(avg(rating),2) from visible),
  'distribution',(select jsonb_agg((select count(*) from visible where rating=n) order by n) from generate_series(1,5) n)
 ) into v_result;
 return v_result;
end $$;
revoke all on function public.public_store_reviews_sorted(integer,integer,text) from public,anon,authenticated,service_role;
grant execute on function public.public_store_reviews_sorted(integer,integer,text) to anon,authenticated,service_role;
notify pgrst,'reload schema';
commit;