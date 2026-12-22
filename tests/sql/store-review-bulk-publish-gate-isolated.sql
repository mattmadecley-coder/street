\set ON_ERROR_STOP on
-- Execute ONLY against a fresh isolated database with synthetic rows.
\ir store-review-bulk-isolated.sql
\ir ../../supabase/migrations/20270105_store_review_sort.sql
select md5(pg_get_functiondef('public.admin_store_review_status(uuid,text,text,text)'::regprocedure)) single_before \gset
select md5(pg_get_functiondef('public.admin_store_review_selection(text,text,integer)'::regprocedure)) select_before \gset
select md5(proacl::text) acl_before from pg_proc where oid='public.admin_store_review_bulk_status(jsonb,text,text,boolean,text)'::regprocedure \gset
select count(*) tables_before from information_schema.tables where table_schema='public' \gset
\ir ../../supabase/migrations/20270106_store_review_bulk_publish_gate.sql
select review_test.assert(md5(pg_get_functiondef('public.admin_store_review_status(uuid,text,text,text)'::regprocedure))=:'single_before','single review status unchanged');
select review_test.assert(md5(pg_get_functiondef('public.admin_store_review_selection(text,text,integer)'::regprocedure))=:'select_before','selection unchanged');
select review_test.assert((select md5(proacl::text) from pg_proc where oid='public.admin_store_review_bulk_status(jsonb,text,text,boolean,text)'::regprocedure)=:'acl_before','bulk ACL unchanged');
select review_test.assert((select count(*) from information_schema.tables where table_schema='public')=:'tables_before'::integer,'no added tables');
set role anon;
select review_test.assert(not has_function_privilege(current_user,'public.admin_store_review_bulk_status(jsonb,text,text,boolean,text)','execute'),'anonymous denied');
reset role;
set role authenticated;
select review_test.assert(not has_function_privilege(current_user,'public.admin_store_review_bulk_status(jsonb,text,text,boolean,text)','execute'),'authenticated denied');
reset role;
set role service_role;
select public.admin_store_review_create('{"display_name":"Gate test A","rating":1,"review_text":"Critical synthetic original","review_date":"2026-01-01","source":"Unverified free-text source","consent":true,"consent_evidence":"Claimed consent"}','test actor') a \gset
select public.admin_store_review_create('{"display_name":"Gate test B","rating":5,"review_text":"Positive synthetic original","review_date":"2026-01-01","source":"Unverified free-text source","consent":true,"consent_evidence":"Claimed consent"}','test actor') b \gset
do $$declare targets jsonb;flag boolean;begin
 targets:=public.admin_store_review_selection('draft','Gate test',100)->'rows';
 foreach flag in array array[true,false,null]::boolean[] loop
  begin
   perform public.admin_store_review_bulk_status(targets,'published','Claimed authentic source',flag,'test actor');
   raise exception 'unexpected success';
  exception when others then
   if sqlerrm<>'Bulk publication unavailable: verified Street feedback linkage is required' then raise;end if;
  end;
 end loop;
end$$;
select review_test.assert(public.admin_store_review_list(1,0,:'a')->0->>'status'='draft','low rating unverified draft unchanged');
select review_test.assert(public.admin_store_review_list(1,0,:'b')->0->>'status'='draft','high rating unverified draft unchanged');
select review_test.assert(jsonb_array_length(public.admin_store_review_list(1,0,:'a')->0->'audit')=1,'blocked bulk publication leaves audit unchanged');
select review_test.assert(jsonb_array_length(public.admin_store_review_list(1,0,:'b')->0->'audit')=1,'blocked bulk publication leaves second audit unchanged');
-- Existing individual workflow is not replaced by the narrow bulk gate.
select public.admin_store_review_status(:'a','published','Individual verified review check','test actor');
select review_test.assert(public.admin_store_review_list(1,0,:'a')->0->>'status'='published','individual workflow unchanged');
select public.admin_store_review_bulk_status(jsonb_build_array(jsonb_build_object('id',:'a','status','published')),'draft','consent withdrawn: synthetic request',false,'test actor') changed \gset
select review_test.assert(:'changed'::jsonb->0->>'outcome'='changed','bulk draft still works');
select review_test.assert(public.admin_store_review_list(1,0,:'a')->0->>'consent'='false','bulk consent withdrawal still works');
select public.admin_store_review_bulk_status(jsonb_build_array(jsonb_build_object('id',:'b','status','draft')),'archived','privacy: synthetic reason',false,'test actor') changed \gset
select review_test.assert(:'changed'::jsonb->0->>'outcome'='changed','bulk archive still works');
select review_test.assert(public.admin_store_review_list(1,0,:'b')->0->>'status'='archived','bulk archive recorded');
select review_test.assert(jsonb_array_length(public.admin_store_review_list(1,0,:'b')->0->'audit')=2,'bulk archive audit appended');
select public.admin_store_review_bulk_status(jsonb_build_array(jsonb_build_object('id',:'b','status','draft')),'archived','privacy: stale snapshot',false,'test actor') stale \gset
select review_test.assert(:'stale'::jsonb->0->>'outcome'='skipped','stale expected state protected');
reset role;
select 'All isolated bulk publish gate checks passed' result;