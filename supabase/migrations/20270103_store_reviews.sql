begin;
-- No initial rows. All original submissions and moderation evidence remain private.
create table public.store_reviews (
 id uuid primary key default gen_random_uuid(),
 display_name text not null check (length(btrim(display_name)) between 1 and 100),
 rating integer not null check (rating between 1 and 5),
 review_text text not null check (length(btrim(review_text)) between 1 and 5000),
 original_text text not null,
 original_rating integer not null check (original_rating = rating),
 review_date date not null check (review_date >= date '1900-01-01'),
 source text not null check (length(btrim(source)) between 1 and 1000),
 consent boolean not null default false,
 consent_evidence text not null default '' check (length(consent_evidence)<=2000),
 items jsonb not null default '[]' check (jsonb_typeof(items)='array' and jsonb_array_length(items)<=20),
 order_evidence text not null default '' check (length(order_evidence)<=1000),
 photo_links jsonb not null default '[]' check (jsonb_typeof(photo_links)='array' and jsonb_array_length(photo_links)<=4),
 status text not null default 'draft' check (status in ('draft','published','archived')),
 fingerprint text not null unique check (fingerprint ~ '^[0-9a-f]{64}$'),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 check (status <> 'published' or (consent and length(btrim(consent_evidence))>0))
);
create index store_reviews_public_idx on public.store_reviews(review_date desc,id desc) where status='published' and consent;
create table public.store_review_photos (
 id uuid primary key default gen_random_uuid(),
 review_id uuid not null references public.store_reviews(id) on delete restrict,
 mime text not null check (mime in ('image/jpeg','image/webp')),
 base64 text not null check (length(base64) between 8 and 800000 and base64 ~ '^[A-Za-z0-9+/]+={0,2}$'),
 consent_evidence text not null check (length(btrim(consent_evidence)) between 1 and 2000),
 created_at timestamptz not null default now(),
 archived_at timestamptz
);
create index store_review_photos_review_idx on public.store_review_photos(review_id,created_at);
create table public.store_review_audit (
 id bigint generated always as identity primary key,
 review_id uuid not null references public.store_reviews(id) on delete restrict,
 action text not null,
 actor text not null,
 reason text not null,
 detail jsonb not null default '{}',
 created_at timestamptz not null default now()
);
create index store_review_audit_review_idx on public.store_review_audit(review_id,id);
alter table public.store_reviews enable row level security;
alter table public.store_review_photos enable row level security;
alter table public.store_review_audit enable row level security;
-- No direct table grants, including service_role: only explicit RPCs below.
revoke all on public.store_reviews,public.store_review_photos,public.store_review_audit from public,anon,authenticated,service_role;
revoke all on sequence public.store_review_audit_id_seq from public,anon,authenticated,service_role;

create function public.store_review_fingerprint(p jsonb)
returns text language sql immutable security invoker set search_path=pg_catalog as $$
 select encode(sha256(convert_to(jsonb_build_array(
 lower(regexp_replace(btrim(p->>'source'),'[[:space:]]+',' ','g')),
 lower(regexp_replace(btrim(p->>'display_name'),'[[:space:]]+',' ','g')),
 p->>'review_date',p->>'rating',
 lower(regexp_replace(btrim(p->>'review_text'),'[[:space:]]+',' ','g'))
 )::text,'UTF8')),'hex');
$$;
create function public.store_review_items(p_items jsonb)
returns jsonb language plpgsql stable security invoker set search_path=pg_catalog as $$
declare v_item jsonb; v_id uuid; v_qty integer; v_name text; v_result jsonb:='[]'; v_ids uuid[]:='{}';
begin
 if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items)>20 then raise exception 'Invalid items'; end if;
 for v_item in select value from jsonb_array_elements(p_items) loop
   if jsonb_typeof(v_item) is distinct from 'object' or jsonb_typeof(v_item->'quantity') is distinct from 'number' or (v_item->>'quantity') !~ '^[0-9]{1,3}$' then raise exception 'Invalid item quantity'; end if;
   v_id:=(v_item->>'product_id')::uuid; v_qty:=(v_item->>'quantity')::integer;
   if v_qty not between 1 and 999 or v_id is null or v_id=any(v_ids) then raise exception 'Invalid or duplicate item'; end if;
   select b.name || ' ' || p.title into v_name from public.products p join public.brands b on b.id=p.brand_id where p.id=v_id;
   if v_name is null then raise exception 'Unknown catalog item'; end if;
   v_ids:=array_append(v_ids,v_id); v_result:=v_result||jsonb_build_array(jsonb_build_object('product_id',v_id,'name',v_name,'quantity',v_qty));
 end loop;
 return v_result;
end $$;
create function public.store_review_links(p_links jsonb)
returns jsonb language plpgsql immutable security invoker set search_path=pg_catalog as $$
declare v_link text;
begin
 if jsonb_typeof(p_links) is distinct from 'array' or jsonb_array_length(p_links)>4 then raise exception 'Invalid photo links'; end if;
 for v_link in select jsonb_array_elements_text(p_links) loop
  if length(v_link)>2048 or v_link !~ '^https://[^[:space:]@]+$' then raise exception 'Invalid HTTPS photo source reference'; end if;
 end loop;
 return p_links;
end $$;
create function public.store_review_audit_append(p_id uuid,p_action text,p_actor text,p_reason text,p_detail jsonb)
returns void language plpgsql security invoker set search_path=pg_catalog as $$
begin
 if coalesce(length(btrim(p_actor)),0) not between 1 and 300 or coalesce(length(btrim(p_reason)),0) not between 1 and 2000 then raise exception 'Actor and reason required'; end if;
 insert into public.store_review_audit(review_id,action,actor,reason,detail) values(p_id,p_action,p_actor,p_reason,p_detail);
end $$;

create function public.admin_store_review_create(p_input jsonb,p_actor text)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare v_id uuid;
begin
 if jsonb_typeof(p_input->'rating') is distinct from 'number' or (p_input->>'rating') !~ '^[1-5]$' or jsonb_typeof(p_input->'consent') is distinct from 'boolean' then raise exception 'Invalid review rating or consent'; end if;
 if (p_input->>'review_date')::date>current_date then raise exception 'Future review date'; end if;
 if (p_input->>'consent')::boolean and coalesce(length(btrim(p_input->>'consent_evidence')),0)<1 then raise exception 'Display consent evidence required'; end if;
 insert into public.store_reviews(display_name,rating,review_text,original_text,original_rating,review_date,source,consent,consent_evidence,items,order_evidence,photo_links,fingerprint)
 values(btrim(p_input->>'display_name'),(p_input->>'rating')::integer,btrim(p_input->>'review_text'),p_input->>'review_text',(p_input->>'rating')::integer,(p_input->>'review_date')::date,btrim(p_input->>'source'),(p_input->>'consent')::boolean,coalesce(p_input->>'consent_evidence',''),public.store_review_items(coalesce(p_input->'items','[]')),coalesce(p_input->>'order_evidence',''),public.store_review_links(coalesce(p_input->'photo_links','[]')),public.store_review_fingerprint(p_input))
 returning id into v_id;
 perform public.store_review_audit_append(v_id,'create',p_actor,'Draft created from source',p_input);
 return v_id;
exception when unique_violation then raise exception 'Duplicate review (already recorded)' using errcode='23505';
end $$;
create function public.admin_store_review_duplicates(p_inputs jsonb)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
begin
 if jsonb_typeof(p_inputs) is distinct from 'array' or jsonb_array_length(p_inputs)>500 then raise exception 'Maximum 500 duplicate checks'; end if;
 return coalesce((select jsonb_agg(exists(select 1 from public.store_reviews r where r.fingerprint=public.store_review_fingerprint(i.value)) order by i.ordinality) from jsonb_array_elements(p_inputs) with ordinality i(value,ordinality)),'[]');
end $$;
create function public.admin_store_review_edit(p_id uuid,p_input jsonb,p_reason text,p_actor text)
returns void language plpgsql security definer set search_path=pg_catalog as $$
declare v_old public.store_reviews%rowtype;
begin
 select * into strict v_old from public.store_reviews where id=p_id for update;
 if jsonb_typeof(p_input->'consent') is distinct from 'boolean' then raise exception 'Invalid consent'; end if;
 if (p_input->>'review_date')::date>current_date then raise exception 'Future review date'; end if;
 if (p_input->>'consent')::boolean and coalesce(length(btrim(p_input->>'consent_evidence')),0)<1 then raise exception 'Display consent evidence required'; end if;
 if v_old.status='published' and not (p_input->>'consent')::boolean and lower(btrim(p_reason)) !~ '^consent withdrawn:[[:space:]]*[^[:space:]]' then raise exception 'Consent withdrawal reason required'; end if;
 update public.store_reviews set display_name=btrim(p_input->>'display_name'),review_date=(p_input->>'review_date')::date,source=btrim(p_input->>'source'),consent=(p_input->>'consent')::boolean,consent_evidence=coalesce(p_input->>'consent_evidence',''),items=public.store_review_items(coalesce(p_input->'items','[]')),order_evidence=coalesce(p_input->>'order_evidence',''),photo_links=public.store_review_links(coalesce(p_input->'photo_links','[]')),status=case when v_old.status='published' and not (p_input->>'consent')::boolean then 'draft' else v_old.status end,updated_at=now() where id=p_id;
 perform public.store_review_audit_append(p_id,'metadata',p_actor,p_reason,(to_jsonb(v_old)-'fingerprint'));
end $$;
create function public.admin_store_review_redact(p_id uuid,p_exact text,p_reason text,p_actor text)
returns void language plpgsql security definer set search_path=pg_catalog as $$
declare v_old text; v_next text;
begin
 select review_text into strict v_old from public.store_reviews where id=p_id for update;
 if lower(btrim(p_reason)) !~ '^(privacy|profanity):[[:space:]]*[^[:space:]]' then raise exception 'Redaction requires privacy: or profanity: and an explanation'; end if;
 if coalesce(length(btrim(p_exact)),0)<1 or length(p_exact)>=length(v_old) or position(p_exact in v_old)=0 or position('[redacted]' in p_exact)>0 then raise exception 'Exact partial text required'; end if;
 v_next:=replace(v_old,p_exact,'[redacted]');
 -- Prevent erasing the entire review, even across repeated redactions.
 if length(btrim(replace(v_next,'[redacted]','')))<1 or length(v_next)>5000 then raise exception 'Redaction must preserve remaining text'; end if;
 update public.store_reviews set review_text=v_next,updated_at=now() where id=p_id;
 perform public.store_review_audit_append(p_id,'redact',p_actor,p_reason,jsonb_build_object('before',v_old,'after',v_next));
end $$;
create function public.admin_store_review_status(p_id uuid,p_status text,p_reason text,p_actor text)
returns void language plpgsql security definer set search_path=pg_catalog as $$
declare v_old public.store_reviews%rowtype;
begin
 select * into strict v_old from public.store_reviews where id=p_id for update;
 if p_status not in ('draft','published','archived') or p_status=v_old.status then raise exception 'Invalid review status transition'; end if;
 if p_status='published' and (v_old.status='archived' or not v_old.consent or btrim(v_old.consent_evidence)='' or btrim(v_old.source)='') then raise exception 'Publish requires a consented draft and provenance'; end if;
 if (p_status='archived' or (v_old.status='published' and p_status='draft')) and lower(btrim(p_reason)) !~ '^(consent withdrawn|privacy|duplicate|fraud/spam|irrelevant|policy violation):[[:space:]]*[^[:space:]]' then raise exception 'Removal reason must be unrelated to review rating or sentiment'; end if;
 update public.store_reviews set status=p_status,
 consent=case when lower(btrim(p_reason))~'^consent withdrawn:' then false else v_old.consent end,updated_at=now() where id=p_id;
 perform public.store_review_audit_append(p_id,'status',p_actor,p_reason,jsonb_build_object('before',v_old.status,'after',p_status,'previous_consent',v_old.consent,'previous_consent_evidence',v_old.consent_evidence));
end $$;
create function public.admin_store_review_photo_add(p_id uuid,p_base64 text,p_mime text,p_consent_evidence text,p_actor text)
returns uuid language plpgsql security definer set search_path=pg_catalog as $$
declare v_id uuid; v_bytes bytea;
begin
 perform 1 from public.store_reviews where id=p_id and status<>'archived' for update;
 if not found then raise exception 'Review unavailable'; end if;
 if (select count(*) from public.store_review_photos where review_id=p_id and archived_at is null)>=4 then raise exception 'Maximum four active images'; end if;
 if coalesce(length(p_base64),0)>800000 or p_mime not in ('image/jpeg','image/webp') then raise exception 'Unsupported review image'; end if;
 v_bytes:=decode(p_base64,'base64');
 if octet_length(v_bytes)>600000 or (p_mime='image/jpeg' and substring(v_bytes from 1 for 3)<>decode('ffd8ff','hex')) or (p_mime='image/webp' and (substring(v_bytes from 1 for 4)<>convert_to('RIFF','UTF8') or substring(v_bytes from 9 for 4)<>convert_to('WEBP','UTF8'))) then raise exception 'Invalid normalized image'; end if;
 insert into public.store_review_photos(review_id,mime,base64,consent_evidence) values(p_id,p_mime,p_base64,p_consent_evidence) returning id into v_id;
 perform public.store_review_audit_append(p_id,'photo_add',p_actor,'Consent evidence recorded',jsonb_build_object('photo_id',v_id,'consent_evidence',p_consent_evidence));
 return v_id;
end $$;
create function public.admin_store_review_photo_remove(p_id uuid,p_photo_id uuid,p_reason text,p_actor text)
returns void language plpgsql security definer set search_path=pg_catalog as $$
begin
 update public.store_review_photos set archived_at=now() where id=p_photo_id and review_id=p_id and archived_at is null;
 if not found then raise exception 'Review photo unavailable'; end if;
 perform public.store_review_audit_append(p_id,'photo_remove',p_actor,p_reason,jsonb_build_object('photo_id',p_photo_id));
end $$;
create function public.admin_store_review_list(p_limit integer,p_offset integer,p_id uuid default null)
returns jsonb language sql stable security definer set search_path=pg_catalog set statement_timeout='5s' as $$
 select coalesce(jsonb_agg(row_data order by created_at desc,id desc),'[]') from (
  select r.id,r.created_at,(to_jsonb(r)-'fingerprint')||jsonb_build_object(
   'photos',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'created_at',p.created_at,'consent_evidence',p.consent_evidence) order by p.created_at,p.id) from public.store_review_photos p where p.review_id=r.id and p.archived_at is null),'[]'),
   'audit',coalesce((select jsonb_agg(to_jsonb(a)-'id'-'review_id' order by a.id) from public.store_review_audit a where a.review_id=r.id),'[]')
  ) row_data from public.store_reviews r where p_id is null or r.id=p_id order by r.created_at desc,r.id desc limit least(greatest(coalesce(p_limit,50),1),100) offset greatest(coalesce(p_offset,0),0)
 ) s
$$;
create function public.admin_store_review_photo(p_id uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog as $$
 select jsonb_build_object('mime',mime,'base64',base64) from public.store_review_photos where id=p_id and archived_at is null
$$;
create function public.public_store_reviews(p_limit integer,p_offset integer)
returns jsonb language sql stable security definer set search_path=pg_catalog set statement_timeout='5s' as $$
 with visible as (select r.id,r.display_name,r.rating,r.review_text,r.review_date,
    coalesce((select jsonb_agg(jsonb_build_object('name',i.value->>'name','quantity',i.value->'quantity') order by i.ordinality)
    from jsonb_array_elements(r.items) with ordinality i(value,ordinality)),'[]') items
    from public.store_reviews r where r.status='published' and r.consent and btrim(r.consent_evidence)<>''), page as (
  select v.*,coalesce((select jsonb_agg(p.id order by p.created_at,p.id) from public.store_review_photos p where p.review_id=v.id and p.archived_at is null and btrim(p.consent_evidence)<>''),'[]') photo_ids from visible v order by review_date desc,id desc limit least(greatest(coalesce(p_limit,20),1),50) offset greatest(coalesce(p_offset,0),0)
 )
 select jsonb_build_object('reviews',coalesce((select jsonb_agg(to_jsonb(page) order by review_date desc,id desc) from page),'[]'),'review_count',(select count(*) from visible),'average_rating',(select round(avg(rating),2) from visible),'distribution',(select jsonb_agg((select count(*) from visible where rating=n) order by n) from generate_series(1,5) n))
$$;
create function public.public_store_review_photo(p_id uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog as $$
 select jsonb_build_object('mime',p.mime,'base64',p.base64) from public.store_review_photos p join public.store_reviews r on r.id=p.review_id where p.id=p_id and p.archived_at is null and btrim(p.consent_evidence)<>'' and r.status='published' and r.consent and btrim(r.consent_evidence)<>''
$$;
revoke all on function public.store_review_fingerprint(jsonb),public.store_review_items(jsonb),public.store_review_links(jsonb),public.store_review_audit_append(uuid,text,text,text,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.admin_store_review_create(jsonb,text),public.admin_store_review_duplicates(jsonb),public.admin_store_review_edit(uuid,jsonb,text,text),public.admin_store_review_redact(uuid,text,text,text),public.admin_store_review_status(uuid,text,text,text),public.admin_store_review_photo_add(uuid,text,text,text,text),public.admin_store_review_photo_remove(uuid,uuid,text,text),public.admin_store_review_list(integer,integer,uuid),public.admin_store_review_photo(uuid) from public,anon,authenticated,service_role;
grant execute on function public.admin_store_review_create(jsonb,text),public.admin_store_review_duplicates(jsonb),public.admin_store_review_edit(uuid,jsonb,text,text),public.admin_store_review_redact(uuid,text,text,text),public.admin_store_review_status(uuid,text,text,text),public.admin_store_review_photo_add(uuid,text,text,text,text),public.admin_store_review_photo_remove(uuid,uuid,text,text),public.admin_store_review_list(integer,integer,uuid),public.admin_store_review_photo(uuid) to service_role;
revoke all on function public.public_store_reviews(integer,integer),public.public_store_review_photo(uuid) from public,anon,authenticated,service_role;
grant execute on function public.public_store_reviews(integer,integer),public.public_store_review_photo(uuid) to anon,authenticated,service_role;
notify pgrst,'reload schema';
commit;
