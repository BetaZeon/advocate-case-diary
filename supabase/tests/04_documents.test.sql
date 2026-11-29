-- Documents: register (validation + jawabdawa auto-prepare), update, soft delete/restore, purge.
begin;
create extension if not exists pgtap with schema extensions;
select plan(27);

create function public._t(p_name text) returns uuid language sql stable as $$ select current_setting('t.' || p_name)::uuid $$;
create function public._t_cat(p_code text) returns uuid language sql stable as $$ select id from public.document_categories where code = p_code $$;
create function public._t_path(p_case text, p_file text) returns text language sql stable as $$
  select 'aaaaaaaa-0000-4000-8000-0000000000d1/' || current_setting('t.' || p_case) || '/' || p_file $$;
grant execute on function public._t(text), public._t_cat(text), public._t_path(text, text) to authenticated;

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
select throws_like(format($$select public.register_document(%L, %L, 'a.exe', %L, 'application/x-msdownload', 10)$$, _t('c1'), _t_cat('fir'), _t_path('c1', 'a.exe')),
  'VALIDATION: file type%', 'mime type whitelist');
select throws_like(format($$select public.register_document(%L, %L, 'a.pdf', %L, 'application/pdf', 26214401)$$, _t('c1'), _t_cat('fir'), _t_path('c1', 'big.pdf')),
  'VALIDATION: file size%', '25MB size limit');
select throws_like(format($$select public.register_document(%L, gen_random_uuid(), 'a.pdf', %L, 'application/pdf', 10)$$, _t('c1'), _t_path('c1', 'a.pdf')),
  'NOT_FOUND: document category%', 'unknown category');

-- register + auto-prepare
select set_config('t.d1', public.register_document(_t('c1'), _t_cat('fir'), 'FIR.pdf', _t_path('c1', 'u1-fir.pdf'), 'application/pdf', 1234)::text, true);
select is((select count(*) from public.case_documents where case_id = _t('c1')), 1::bigint, 'document registered');
select is((select stage::text from public.jawabdawa_tracking where case_id = _t('c1')), 'pending_preparation', 'non-draft upload does not change jawabdawa');
select is((select count(*) from public.case_activity where case_id = _t('c1') and event_type = 'document_uploaded'), 1::bigint, 'document_uploaded activity');
select throws_like(format($$select public.register_document(%L, %L, 'dup.pdf', %L, 'application/pdf', 10)$$, _t('c1'), _t_cat('fir'), _t_path('c1', 'u1-fir.pdf')),
  'VALIDATION: storage_path is already registered', 'storage_path unique');

select set_config('t.d2', public.register_document(_t('c1'), _t_cat('jawabdawa_draft'), 'Draft.docx', _t_path('c1', 'u2-draft.docx'),
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 4000)::text, true);
select results_eq(format($$select stage::text, prepared_at is not null from public.jawabdawa_tracking where case_id = %L$$, _t('c1')),
  $$values ('prepared'::text, true)$$, 'jawabdawa_draft upload auto-advances to prepared');
select is((select (metadata ->> 'auto')::boolean from public.case_activity where case_id = _t('c1') and event_type = 'jawabdawa_prepared'), true,
  'auto jawabdawa_prepared activity');
select lives_ok(format($$select public.register_document(%L, %L, 'Draft2.docx', %L, 'application/msword', 4000)$$, _t('c1'), _t_cat('jawabdawa_draft'), _t_path('c1', 'u3-draft.doc')),
  'second draft upload ok');
select is((select count(*) from public.case_activity where case_id = _t('c1') and event_type = 'jawabdawa_prepared'), 1::bigint, 'no second auto-prepare');

select lives_ok(format($$select public.register_document(%L, %L, 'Draft.pdf', %L, 'application/pdf', 4000)$$, _t('c2'), _t_cat('jawabdawa_draft'), _t_path('c2', 'u4-draft.pdf')),
  'draft upload on registration-pending case');
select is((select stage::text from public.jawabdawa_tracking where case_id = _t('c2')), 'pending_preparation', 'no auto-prepare unless lifecycle allocated');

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

select * from finish();
rollback;
