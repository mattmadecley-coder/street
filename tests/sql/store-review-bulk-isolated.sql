\set ON_ERROR_STOP on
-- Execute only in an empty disposable database, never live.
\ir store-reviews-isolated.sql
\ir ../../supabase/migrations/20270104_store_review_bulk.sql
set role anon;
select review_test.assert(not has_function_privilege(current_user,'public.admin_store_review_selection(text,text,integer)','execute'),'anon denied review selection');
select review_test.assert(not has_function_privilege(current_user,'public.admin_store_review_bulk_status(jsonb,text,text,boolean,text)','execute'),'anon denied bulk mutation');
reset role;
set role authenticated;
select review_test.assert(not has_function_privilege(current_user,'public.admin_store_review_bulk_status(jsonb,text,text,boolean,text)','execute'),'authenticated denied bulk mutation');
reset role;
set role service_role;
select public.admin_store_review_create('{"display_name":"Bulk A","rating":1,"review_text":"Critical bulk original","review_date":"2026-01-01","source":"Synthetic bulk fixture","consent":true,"consent_evidence":"synthetic evidence"}','test actor') a \gset
select public.admin_store_review_create('{"display_name":"Bulk B","rating":5,"review_text":"Positive test original","review_date":"2026-01-01","source":"Synthetic bulk fixture","consent":false}','test actor') b \gset
select public.admin_store_review_create('{"display_name":"Bulk C","rating":2,"review_text":"Archived test original","review_date":"2026-01-01","source":"Synthetic bulk fixture","consent":true,"consent_evidence":"synthetic evidence"}','test actor') c \gset
select public.admin_store_review_status(:'c','archived','privacy: synthetic archive','test actor');
select review_test.assert(public.admin_store_review_selection('all','  SYNTHETIC BULK FIXTURE ',2)->>'matched_count'='3','exact matched count');
select review_test.assert(public.admin_store_review_selection('all','synthetic bulk fixture',2)->>'truncated'='true','truncated if capped');
select review_test.assert(jsonb_array_length(public.admin_store_review_selection('all','synthetic bulk fixture',2)->'rows')=2,'bounded selected rows');
select review_test.assert(public.admin_store_review_selection('draft','bulk',20000)->>'matched_count'='2','status and search combined');
select review_test.assert(public.admin_store_review_selection('all','%',20000)->>'matched_count'='0','literal search not wildcard');
select review_test.assert(not exists(select 1 from jsonb_array_elements(public.admin_store_review_selection('all','synthetic bulk fixture',20)->'rows') t where (select count(*) from jsonb_object_keys(t))<>2),'snapshot fields only id/status');
do $$declare t jsonb;begin
 t:=public.admin_store_review_selection('draft','bulk',20)->'rows';
 begin perform public.admin_store_review_bulk_status(t,'published','Publish test',false,'test actor');raise exception 'unexpected success';exception when others then if sqlerrm='unexpected success' then raise;end if;end;
 begin perform public.admin_store_review_bulk_status(t,'archived','rating too low',false,'test actor');raise exception 'unexpected success';exception when others then if sqlerrm='unexpected success' then raise;end if;end;
 begin perform public.admin_store_review_bulk_status(t||t,'published','Publish test',true,'test actor');raise exception 'unexpected success';exception when others then if sqlerrm='unexpected success' then raise;end if;end;
 begin perform public.admin_store_review_bulk_status('[{"id":"not-a-uuid","status":"draft"}]','published','Publish test',true,'test actor');raise exception 'unexpected success';exception when others then if sqlerrm='unexpected success' then raise;end if;end;
 begin perform public.admin_store_review_bulk_status((select jsonb_agg(jsonb_build_object('id',gen_random_uuid(),'status','draft')) from generate_series(1,101)),'published','Publish test',true,'test actor');raise exception 'unexpected success';exception when others then if sqlerrm='unexpected success' then raise;end if;end;
end$$;
select public.admin_store_review_bulk_status(jsonb_build_array(
 jsonb_build_object('id',:'a','status','draft'),jsonb_build_object('id',:'b','status','draft'),jsonb_build_object('id',:'c','status','archived'),
 jsonb_build_object('id','00000000-0000-4000-8000-00000000abcd','status','draft')
),'published','Source reviews and consent checked',true,'test actor') result \gset
select review_test.assert((select count(*) from jsonb_array_elements(:'result'::jsonb) where value->>'outcome'='changed')=1,'one eligible publish');
select review_test.assert((select count(*) from jsonb_array_elements(:'result'::jsonb) where value->>'outcome'='failed')=2,'unconsented and archived fail');
select review_test.assert((select count(*) from jsonb_array_elements(:'result'::jsonb) where value->>'outcome'='skipped')=1,'missing target skipped');
select review_test.assert(public.public_store_reviews(20,0)->'distribution'='[1,0,0,0,0]'::jsonb,'critical review remains visible');
select review_test.assert(public.admin_store_review_list(1,0,:'a')->0->>'original_text'='Critical bulk original','original preserved');
select review_test.assert(jsonb_array_length(public.admin_store_review_list(1,0,:'a')->0->'audit')=2,'single-row audit appended');
select review_test.assert(public.admin_store_review_list(1,0,:'a')->0->'audit'->1->>'reason' like 'Bulk publish attested: authenticity, verified source, display consent. %','publish attestation audited');
select public.admin_store_review_bulk_status(jsonb_build_array(jsonb_build_object('id',:'a','status','draft')),'archived','privacy: synthetic stale action',false,'test actor') stale \gset
select review_test.assert(:'stale'::jsonb->0->>'outcome'='skipped','stale snapshot skipped');
select review_test.assert(public.admin_store_review_list(1,0,:'a')->0->>'status'='published','stale request did not change row');
select public.admin_store_review_bulk_status(jsonb_build_array(jsonb_build_object('id',:'a','status','published')),'draft','consent withdrawn: synthetic request',false,'test actor') withdrawn \gset
select review_test.assert(:'withdrawn'::jsonb->0->>'outcome'='changed','consent withdrawal changed');
select review_test.assert(public.admin_store_review_list(1,0,:'a')->0->>'consent'='false','consent withdrawn persisted');
select review_test.assert(public.public_store_reviews(20,0)->>'review_count'='0','unpublished review removed');
reset role;
select 'All isolated bulk review checks passed' result;