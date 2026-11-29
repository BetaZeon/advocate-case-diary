-- Documents: register (storage object required, metadata trusted, validation + jawabdawa auto-prepare),
-- update, soft delete/restore, purge, orphan listing.
begin;
create extension if not exists pgtap with schema extensions;
select plan(37);

create function public._t(p_name text) returns uuid language sql stable as $$ select current_setting('t.' || p_name)::uuid $$;
create function public._t_cat(p_code text) returns uuid language sql stable as $$ select id from public.document_categories where code = p_code $$;
create function public._t_path(p_case text, p_file text) returns text language sql stable as $$
  select 'aaaaaaaa-0000-4000-8000-0000000000d1/' || current_setting('t.' || p_case) || '/' || p_file $$;
-- creates the storage object register_document now requires; returns its path
create function public._t_obj(p_case text, p_file text, p_size bigint, p_mime text) returns text
language plpgsql security definer set search_path = '' as $$
declare v text := public._t_path(p_case, p_file);
begin
  insert into storage.objects (bucket_id, name, owner_id, metadata)
  values ('case-documents', v, 'aaaaaaaa-0000-4000-8000-0000000000d1',
          case when p_size is null then null else jsonb_build_object('size', p_size, 'mimetype', p_mime) end);
  return v;
end $$;
grant execute on function public._t(text), public._t_cat(text), public._t_path(text, text), public._t_obj(text, text, bigint, text) to authenticated;

insert into auth.users (id, email, aud, role) values
  ('aaaaaaaa-0000-4000-8000-0000000000d1', 'doc-a@test.local', 'authenticated', 'authenticated');
insert into public.companies (id, owner_id, name) values
  ('aaaaaaaa-c000-4000-8000-0000000000d1', 'aaaaaaaa-0000-4000-8000-0000000000d1', 'Doc Co');

set local role authenticated;
set local request.jwt.claims to '{"sub":"aaaaaaaa-0000-4000-8000-0000000000d1","role":"authenticated"}';

select set_config('t.c1', public.create_case('{"company_id":"aaaaaaaa-c000-4000-8000-0000000000d1","appointment_date":"2026-04-01","case_title":"Doc case","claimant_name":"Doc Claimant"}', false, false) ->> 'case_id', true);
select set_config('t.c2', public.create_case('{"company_id":"aaaaaaaa-c000-4000-8000-0000000000d1","appointment_date":"2026-04-01","case_title":"Reg doc case","claimant_name":"Doc Claimant"}', true, false) ->> 'case_id', true);

-- validation
select throws_like(format($$select public.register_document(%L, %L, 'a.pdf', 'someone-else/%s/a.pdf', 'application/pdf', 10)$$, _t('c1'), _t_cat('fir'), _t('c1')),
  'VALIDATION: storage_path%', 'storage_path must be under <uid>/<case_id>/');
select throws_like(format($$select public.register_document(%L, %L, 'a.pdf', %L, 'application/pdf', 10)$$, _t('c1'), _t_cat('fir'), _t_path('c2', 'a.pdf')),
  'VALIDATION: storage_path%', 'storage_path must match the case');
select throws_like(format($$select public.register_document(%L, %L, 'a.pdf', %L, 'application/pdf', 10)$$, _t('c1'), _t_cat('fir'), _t_path('c1', 'missing.pdf')),
  'VALIDATION: uploaded file not found', 'storage object must exist');
select throws_like(format($$select public.register_document(%L, %L, 'a.exe', %L, 'application/pdf', 10)$$, _t('c1'), _t_cat('fir'), _t_obj('c1', 'a.exe', 10, 'application/x-msdownload')),
  'VALIDATION: file type%', 'mime type from storage metadata is validated (client claim ignored)');
select throws_like(format($$select public.register_document(%L, %L, 'a2.exe', %L, 'application/x-msdownload', 10)$$, _t('c1'), _t_cat('fir'), _t_obj('c1', 'a2.exe', null, null)),
  'VALIDATION: file type%', 'mime type whitelist');
select throws_like(format($$select public.register_document(%L, %L, 'a.pdf', %L, 'application/pdf', 26214401)$$, _t('c1'), _t_cat('fir'), _t_obj('c1', 'big.pdf', null, null)),
  'VALIDATION: file size%', '25MB size limit');
select throws_like(format($$select public.register_document(%L, %L, 'b.pdf', %L, 'application/pdf', 100)$$, _t('c1'), _t_cat('fir'), _t_obj('c1', 'big2.pdf', 26214401, 'application/pdf')),
  'VALIDATION: file size%', 'size from storage metadata is validated (client claim ignored)');
select throws_like(format($$select public.register_document(%L, gen_random_uuid(), 'a.pdf', %L, 'application/pdf', 10)$$, _t('c1'), _t_path('c1', 'a.pdf')),
  'NOT_FOUND: document category%', 'unknown category');

-- register + auto-prepare
select set_config('t.d1', public.register_document(_t('c1'), _t_cat('fir'), 'FIR.pdf', _t_obj('c1', 'u1-fir.pdf', 1234, 'application/pdf'), 'application/pdf', 1234)::text, true);
select is((select count(*) from public.case_documents where case_id = _t('c1')), 1::bigint, 'document registered');
select is((select stage::text from public.jawabdawa_tracking where case_id = _t('c1')), 'pending_preparation', 'non-draft upload does not change jawabdawa');
select is((select count(*) from public.case_activity where case_id = _t('c1') and event_type = 'document_uploaded'), 1::bigint, 'document_uploaded activity');
select throws_like(format($$select public.register_document(%L, %L, 'dup.pdf', %L, 'application/pdf', 10)$$, _t('c1'), _t_cat('fir'), _t_path('c1', 'u1-fir.pdf')),
  'VALIDATION: storage_path is already registered', 'storage_path unique');

select set_config('t.d2', public.register_document(_t('c1'), _t_cat('jawabdawa_draft'), 'Draft.docx',
  _t_obj('c1', 'u2-draft.docx', 4000, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 4000)::text, true);
select results_eq(format($$select stage::text, prepared_at is not null from public.jawabdawa_tracking where case_id = %L$$, _t('c1')),
  $$values ('prepared'::text, true)$$, 'jawabdawa_draft upload auto-advances to prepared');
select is((select (metadata ->> 'auto')::boolean from public.case_activity where case_id = _t('c1') and event_type = 'jawabdawa_prepared'), true,
  'auto jawabdawa_prepared activity');
select lives_ok(format($$select public.register_document(%L, %L, 'Draft2.docx', %L, 'application/msword', 4000)$$, _t('c1'), _t_cat('jawabdawa_draft'), _t_obj('c1', 'u3-draft.doc', 4000, 'application/msword')),
  'second draft upload ok');
select is((select count(*) from public.case_activity where case_id = _t('c1') and event_type = 'jawabdawa_prepared'), 1::bigint, 'no second auto-prepare');

select lives_ok(format($$select public.register_document(%L, %L, 'Draft.pdf', %L, 'application/pdf', 4000)$$, _t('c2'), _t_cat('jawabdawa_draft'), _t_obj('c2', 'u4-draft.pdf', 4000, 'application/pdf')),
  'draft upload on registration-pending case');
select is((select stage::text from public.jawabdawa_tracking where case_id = _t('c2')), 'pending_preparation', 'no auto-prepare unless lifecycle allocated');

-- storage metadata wins over client-supplied size / type; no metadata -> client values
select set_config('t.d5', public.register_document(_t('c1'), _t_cat('fir'), 'Meta.pdf', _t_obj('c1', 'u5-meta.pdf', 4321, 'application/pdf'), 'image/png', 999)::text, true);
select results_eq(format($$select size_bytes, mime_type from public.case_documents where id = %L$$, _t('d5')),
  $$values (4321::bigint, 'application/pdf'::text)$$, 'size_bytes / mime_type taken from storage metadata');
select set_config('t.d6', public.register_document(_t('c1'), _t_cat('fir'), 'NoMeta.png', _t_obj('c1', 'u6-nometa.png', null, null), 'image/png', 777)::text, true);
select results_eq(format($$select size_bytes, mime_type from public.case_documents where id = %L$$, _t('d6')),
  $$values (777::bigint, 'image/png'::text)$$, 'client values used when the object has no metadata');
select throws_ok($$select * from public.list_orphan_storage_objects()$$, '42501', null, 'list_orphan_storage_objects not executable by authenticated');

-- update
select lives_ok(format($$select public.update_document(%L, 'FIR copy.pdf', %L)$$, _t('d1'), _t_cat('court_orders')), 'update_document');
select results_eq(format($$select file_name, category_id from public.case_documents where id = %L$$, _t('d1')),
  format($$values ('FIR copy.pdf'::text, %L::uuid)$$, _t_cat('court_orders')), 'document renamed + recategorised');
select is((select metadata #>> '{changes,file_name,old}' from public.case_activity where case_id = _t('c1') and event_type = 'document_updated'), 'FIR.pdf',
  'document_updated activity with changes');

-- soft delete / restore
select lives_ok(format($$select public.soft_delete_document(%L)$$, _t('d1')), 'soft_delete_document');
select ok((select deleted_at is not null from public.case_documents where id = _t('d1')), 'deleted_at set');
select throws_like(format($$select public.soft_delete_document(%L)$$, _t('d1')), 'INVALID_TRANSITION:%', 'delete twice blocked');
select throws_like(format($$select public.update_document(%L, 'x.pdf')$$, _t('d1')), 'INVALID_TRANSITION:%', 'cannot update trashed document');
select lives_ok(format($$select public.restore_document(%L)$$, _t('d1')), 'restore_document');
select throws_like(format($$select public.restore_document(%L)$$, _t('d1')), 'INVALID_TRANSITION:%', 'restore non-deleted blocked');
select is((select array_agg(event_type::text order by id) from public.case_activity where case_id = _t('c1') and event_type in ('document_deleted', 'document_restored')),
  array['document_deleted', 'document_restored'], 'delete/restore activities');

-- purge (service role / postgres only)
select public.soft_delete_document(_t('d2'));
select public.soft_delete_document(_t('d1'));
reset role;
update public.case_documents set deleted_at = now() - interval '31 days' where id = current_setting('t.d2')::uuid;
select results_eq($$select * from public.purge_expired_documents()$$,
  format($$values (%L::text)$$, 'aaaaaaaa-0000-4000-8000-0000000000d1/' || current_setting('t.c1') || '/u2-draft.docx'),
  'purge_expired_documents returns only paths older than 30 days');
select is((select count(*) from public.case_documents where id in (current_setting('t.d1')::uuid, current_setting('t.d2')::uuid)), 1::bigint,
  'expired row deleted, recent trash kept');

-- orphan listing (service role / postgres only): objects without a case_documents row, older than the interval
update storage.objects set created_at = now() - interval '2 days'
 where bucket_id = 'case-documents' and name like 'aaaaaaaa-0000-4000-8000-0000000000d1/%';
insert into storage.objects (bucket_id, name, owner_id, created_at) values
  ('case-documents', 'aaaaaaaa-0000-4000-8000-0000000000d1/' || current_setting('t.c1') || '/fresh-orphan.pdf', 'aaaaaaaa-0000-4000-8000-0000000000d1', now() - interval '1 minute');
select ok((select array_agg(o) from public.list_orphan_storage_objects() o where o like 'aaaaaaaa-0000-4000-8000-0000000000d1/%')
          @> array[public._t_path('c1', 'a.exe'), public._t_path('c1', 'big.pdf'), public._t_path('c1', 'u2-draft.docx')],
  'old unregistered (and purged) objects are listed as orphans');
select is((select count(*) from public.list_orphan_storage_objects() o
            where o in (public._t_path('c1', 'u1-fir.pdf'), public._t_path('c1', 'u5-meta.pdf'), public._t_path('c2', 'u4-draft.pdf'))),
  0::bigint, 'registered objects (incl. trashed rows) are not orphans');
select is((select count(*) from public.list_orphan_storage_objects() o where o like '%/fresh-orphan.pdf'), 0::bigint,
  'objects younger than the default 24 hours are not listed');
select is((select count(*) from public.list_orphan_storage_objects(interval '0 seconds') o where o like '%/fresh-orphan.pdf'), 1::bigint,
  'p_older_than controls the minimum age');

select * from finish();
rollback;
