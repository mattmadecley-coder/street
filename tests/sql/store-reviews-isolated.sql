\set ON_ERROR_STOP on
-- Run only in a fresh temporary PostgreSQL instance, never against real data.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema review_test;
create table public.brands(id uuid primary key,name text);
create table public.products(id uuid primary key,brand_id uuid references public.brands(id),title text);
insert into public.brands values('00000000-0000-4000-8000-000000000001','Synthetic test brand');
insert into public.products values('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001','Synthetic test product');
\ir ../../supabase/migrations/20270103_store_reviews.sql
-- Temporary test helpers use invoker authority.
create function review_test.assert(p boolean,message text) returns void language plpgsql as $$begin if p is distinct from true then raise exception 'Assertion failed: %',message;end if; end$$;
grant usage on schema review_test to anon,authenticated,service_role;
grant execute on function review_test.assert(boolean,text) to anon,authenticated,service_role;
set role anon;
select review_test.assert((public.public_store_reviews(20,0)->>'review_count')='0','no seed data');
select review_test.assert(public.public_store_reviews(20,0)->'average_rating'='null'::jsonb,'empty rating not fabricated');
select review_test.assert(not has_table_privilege(current_user,'public.store_reviews','select'),'private reviews not readable');
select review_test.assert(not has_table_privilege(current_user,'public.store_review_audit','select'),'audit private');
select review_test.assert(not has_table_privilege(current_user,'public.store_review_photos','select'),'photos private');
select review_test.assert(not has_function_privilege(current_user,'public.admin_store_review_create(jsonb,text)','execute'),'anonymous cannot create');
select review_test.assert(not has_function_privilege(current_user,'public.admin_store_review_photo(uuid)','execute'),'anonymous cannot use private photo RPC');
reset role;
set role service_role;
select review_test.assert(not has_table_privilege(current_user,'public.store_review_audit','insert'),'direct audit mutation denied');
select public.admin_store_review_create('{"display_name":"Synthetic test","rating":1,"review_text":"Synthetic critical feedback [private address]","review_date":"2026-01-01","source":"Synthetic test fixture","consent":true,"consent_evidence":"fixture evidence","items":[{"product_id":"00000000-0000-4000-8000-000000000002","name":"INVALID CLIENT SNAPSHOT","quantity":2}],"order_evidence":"PRIVATE-ORDER-REF","photo_links":["https://example.com/private-source.jpg"]}', 'test actor') id \gset
select review_test.assert(public.admin_store_review_duplicates('[{"display_name":"Synthetic test","rating":1,"review_text":"Synthetic critical feedback [private address]","review_date":"2026-01-01","source":"Synthetic test fixture"}]')='[true]'::jsonb,'duplicate found');
select review_test.assert((public.public_store_reviews(1,0)->>'review_count')='0','draft excluded');
select public.admin_store_review_photo_add(:'id','/9j/AA==','image/jpeg','synthetic photo consent evidence','test actor') photo \gset
select review_test.assert(public.public_store_review_photo(:'photo') is null,'draft photo excluded');
select review_test.assert(public.admin_store_review_photo(:'photo')->>'mime'='image/jpeg','admin sees draft photo');
-- Refuse rating-driven suppression, invalid edits, or duplicate insertion.
do $$declare v_id uuid;begin
 v_id:=(public.admin_store_review_list(1,0,null)->0->>'id')::uuid;
 begin perform public.admin_store_review_status(v_id,'archived','rating too low','test actor'); raise exception 'unexpected success'; exception when others then if sqlerrm='unexpected success' then raise; end if; end;
 begin perform public.admin_store_review_redact(v_id,'Synthetic critical feedback','bad review','test actor'); raise exception 'unexpected success'; exception when others then if sqlerrm='unexpected success' then raise; end if; end;
 begin perform public.admin_store_review_create('{"display_name":"SYNTHETIC TEST","rating":1,"review_text":"Synthetic critical feedback [private address]","review_date":"2026-01-01","source":"Synthetic test fixture","consent":true,"consent_evidence":"fixture evidence"}','test actor'); raise exception 'unexpected success'; exception when unique_violation then null;end;
end$$;
select public.admin_store_review_redact(:'id','[private address]','privacy: remove sensitive detail','test actor');
select public.admin_store_review_status(:'id','published','Checked original review and consent','test actor');
reset role;
set role anon;
select review_test.assert(public.public_store_reviews(1,0)->>'review_count'='1','published visible');
select review_test.assert(public.public_store_reviews(1,0)->'distribution'='[1,0,0,0,0]'::jsonb,'critical rating included');
select review_test.assert(public.public_store_reviews(1,0)->'reviews'->0->>'review_text'='Synthetic critical feedback [redacted]','redacted text shown');
select review_test.assert(public.public_store_reviews(1,0)->'reviews'->0->'items'->0->>'name'='Synthetic test brand Synthetic test product','catalog item server derived');
select review_test.assert(not (public.public_store_reviews(1,0)->'reviews'->0->'items'->0 ? 'product_id'),'private product ID omitted');
select review_test.assert(not (public.public_store_reviews(1,0)::text like '%PRIVATE-ORDER-REF%' or public.public_store_reviews(1,0)::text like '%private address%' or public.public_store_reviews(1,0)::text like '%fixture evidence%' or public.public_store_reviews(1,0)::text like '%private-source%'),'no confidential data projected');
select review_test.assert(public.public_store_review_photo(:'photo')->>'mime'='image/jpeg','published consented photo visible');
select review_test.assert(jsonb_array_length(public.public_store_reviews(1,1)->'reviews')=0,'pagination');
reset role;
set role service_role;
select review_test.assert(public.admin_store_review_list(10,0,:'id')->0->>'original_text'='Synthetic critical feedback [private address]','private original preserved');
select review_test.assert(jsonb_array_length(public.admin_store_review_list(10,0,:'id')->0->'audit')=4,'audit created, photo, redact, publish');
select public.admin_store_review_status(:'id','draft','consent withdrawn: synthetic request','test actor');
select review_test.assert(public.public_store_review_photo(:'photo') is null,'unpublished photo no longer public');
select review_test.assert(public.public_store_reviews(1,0)->>'review_count'='0','unpublished review excluded');
select review_test.assert(public.admin_store_review_list(1,0,:'id')->0->>'consent'='false','withdrawal clears publication consent');
do $$declare v_id uuid;begin
 v_id:=(public.admin_store_review_list(1,0,null)->0->>'id')::uuid;
 begin perform public.admin_store_review_status(v_id,'published','Republish attempt','test actor'); raise exception 'unexpected success'; exception when others then if sqlerrm='unexpected success' then raise; end if; end;
end$$;
select public.admin_store_review_photo_remove(:'id',:'photo','privacy removal','test actor');
select review_test.assert(public.admin_store_review_photo(:'photo') is null,'removed photo unavailable');
reset role;
select 'All isolated review checks passed' result;
