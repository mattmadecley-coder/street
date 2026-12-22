\set ON_ERROR_STOP on
-- Synthetic test database only. Never point at production.
\ir store-reviews-isolated.sql
\ir ../../supabase/migrations/20270105_store_review_sort.sql
set role service_role;
select public.admin_store_review_create('{"display_name":"A low photo","rating":1,"review_text":"Critical review","review_date":"2026-01-01","source":"PRIVATE-ORIGIN-A","consent":true,"consent_evidence":"PRIVATE-CONSENT-A","items":[{"product_id":"00000000-0000-4000-8000-000000000002","name":"bad","quantity":2}],"order_evidence":"PRIVATE-ORDER-A"}','test actor') a \gset
select public.admin_store_review_create('{"display_name":"B high link","rating":5,"review_text":"Positive review","review_date":"2026-01-04","source":"PRIVATE-ORIGIN-B","consent":true,"consent_evidence":"PRIVATE-CONSENT-B","photo_links":["https://example.com/private-source-ref.jpg"]}','test actor') b \gset
select public.admin_store_review_create('{"display_name":"C high photo","rating":4,"review_text":"Positive review","review_date":"2026-01-02","source":"Synthetic test fixture","consent":true,"consent_evidence":"fixture evidence"}','test actor') c \gset
select public.admin_store_review_create('{"display_name":"D low removed photo","rating":2,"review_text":"Critical review","review_date":"2026-01-03","source":"Synthetic test fixture","consent":true,"consent_evidence":"fixture evidence"}','test actor') d \gset
select public.admin_store_review_create('{"display_name":"E draft with photo","rating":3,"review_text":"Pending review","review_date":"2026-01-05","source":"Synthetic test fixture","consent":true,"consent_evidence":"fixture evidence"}','test actor') e \gset
select public.admin_store_review_create('{"display_name":"F unconsented draft","rating":3,"review_text":"Pending consent","review_date":"2026-01-06","source":"Synthetic test fixture","consent":false}','test actor') f \gset
select public.admin_store_review_photo_add(:'a','/9j/AA==','image/jpeg','photo evidence','test actor') pa \gset
select public.admin_store_review_photo_add(:'c','/9j/AA==','image/jpeg','photo evidence','test actor') pc \gset
select public.admin_store_review_photo_add(:'d','/9j/AA==','image/jpeg','photo evidence','test actor') pd \gset
select public.admin_store_review_photo_add(:'e','/9j/AA==','image/jpeg','photo evidence','test actor') pe \gset
select public.admin_store_review_photo_remove(:'d',:'pd','privacy removed','test actor');
select public.admin_store_review_status(:'a','published','Authenticity and consent checked','test actor');
select public.admin_store_review_status(:'b','published','Authenticity and consent checked','test actor');
select public.admin_store_review_status(:'c','published','Authenticity and consent checked','test actor');
select public.admin_store_review_status(:'d','published','Authenticity and consent checked','test actor');
reset role;
set role anon;
select review_test.assert((select jsonb_agg(value->>'display_name') from jsonb_array_elements(public.public_store_reviews_sorted(2,0,'photos')->'reviews'))='["C high photo","A low photo"]','photo-first first page includes low rating');
select review_test.assert((select jsonb_agg(value->>'display_name') from jsonb_array_elements(public.public_store_reviews_sorted(2,2,'photos')->'reviews'))='["B high link","D low removed photo"]','photo-first global second page');
select review_test.assert(public.public_store_reviews_sorted()=public.public_store_reviews_sorted(20,0,'photos'),'default photos');
select review_test.assert((select jsonb_agg(value->>'display_name') from jsonb_array_elements(public.public_store_reviews_sorted(4,0,'newest')->'reviews'))='["B high link","D low removed photo","C high photo","A low photo"]','date descending independently of photos');
select review_test.assert((select jsonb_agg(value->>'display_name') from jsonb_array_elements(public.public_store_reviews_sorted(2,0,'highest')->'reviews'))='["B high link","C high photo"]','highest first page');
select review_test.assert((select jsonb_agg(value->>'display_name') from jsonb_array_elements(public.public_store_reviews_sorted(2,2,'highest')->'reviews'))='["D low removed photo","A low photo"]','highest second page contains low scores');
select review_test.assert((select jsonb_agg(value->>'display_name') from jsonb_array_elements(public.public_store_reviews_sorted(2,0,'lowest')->'reviews'))='["A low photo","D low removed photo"]','lowest first page');
select review_test.assert((select jsonb_agg(value->>'display_name') from jsonb_array_elements(public.public_store_reviews_sorted(2,2,'lowest')->'reviews'))='["C high photo","B high link"]','lowest second page');
select review_test.assert(not exists(select 1 from unnest(array['photos','newest','highest','lowest']) s where
  (public.public_store_reviews_sorted(1,1,s)-'reviews')<>(public.public_store_reviews(1,1)-'reviews')),'aggregate counts, average and distribution unchanged for every sort');
select review_test.assert(public.public_store_reviews_sorted(1,0,'photos')->>'review_count'='4','four visible reviews');
select review_test.assert(public.public_store_reviews_sorted(1,0,'photos')->'distribution'='[1,1,0,1,1]','all rating counts retained');
select review_test.assert((public.public_store_reviews_sorted(1,0,'photos')->>'average_rating')::numeric=3,'average across all reviews');
select review_test.assert(not public.public_store_reviews_sorted(20,0,'photos')::text like '%PRIVATE-%','private provenance, order and consent excluded');
select review_test.assert(not exists(select 1 from jsonb_array_elements(public.public_store_reviews_sorted(4,0,'photos')->'reviews') r where r?'has_photo' or r?'position' or r?'source' or r?'original_text' or r?'audit' or exists(select 1 from jsonb_array_elements(r->'items') i where i?'product_id')),'no internal or private fields');
select review_test.assert(public.public_store_reviews_sorted(2,4,'photos')->'reviews'='[]','out-of-range page empty');
select review_test.assert(public.public_store_reviews_sorted(1,0,'photos')->'reviews'->0->'photo_ids'->>0=:'pc','real active consented photo projected');
do $$begin
 begin perform public.public_store_reviews_sorted(0,0,'photos');raise exception 'unexpected success';exception when others then if sqlerrm='unexpected success' then raise;end if;end;
 begin perform public.public_store_reviews_sorted(51,0,'photos');raise exception 'unexpected success';exception when others then if sqlerrm='unexpected success' then raise;end if;end;
 begin perform public.public_store_reviews_sorted(1,-1,'newest');raise exception 'unexpected success';exception when others then if sqlerrm='unexpected success' then raise;end if;end;
 begin perform public.public_store_reviews_sorted(1,100001,'highest');raise exception 'unexpected success';exception when others then if sqlerrm='unexpected success' then raise;end if;end;
 begin perform public.public_store_reviews_sorted(1,0,'unknown');raise exception 'unexpected success';exception when others then if sqlerrm='unexpected success' then raise;end if;end;
end$$;
reset role;
set role service_role;
select public.admin_store_review_status(:'c','draft','consent withdrawn: synthetic request','test actor');
select review_test.assert(public.public_store_reviews_sorted(20,0,'photos')->>'review_count'='3','withdrawn removed from every sort');
select review_test.assert(public.public_store_reviews_sorted(1,0,'photos')->'reviews'->0->>'display_name'='A low photo','remaining photo first');
select public.admin_store_review_photo_remove(:'a',:'pa','privacy removal','test actor');
reset role;
set role authenticated;
select review_test.assert((select jsonb_agg(value->>'display_name') from jsonb_array_elements(public.public_store_reviews_sorted(20,0,'photos')->'reviews'))='["B high link","D low removed photo","A low photo"]','photo removal falls back to newest order');
select review_test.assert(public.public_store_review_photo(:'pa') is null,'removed image no longer accessible');
reset role;
select 'All isolated public review sort checks passed' result;