-- Security: RLS isolation, privileges, enums, bootstrap triggers, storage policies.
begin;
create extension if not exists pgtap with schema extensions;
select plan(67);

-- ---------- fixtures (as postgres) ----------
insert into auth.users (id, email, aud, role, raw_user_meta_data, phone) values
  ('aaaaaaaa-0000-4000-8000-000000000001', 'sec-a@test.local', 'authenticated', 'authenticated', '{"full_name":"Sec A"}', '+910000000001'),
  ('bbbbbbbb-0000-4000-8000-000000000002', 'sec-b@test.local', 'authenticated', 'authenticated', '{}', null);

insert into public.companies (id, owner_id, name) values
  ('aaaaaaaa-c000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001', 'Acme Insurance');

-- ---------- schema-level checks ----------
select is(
  (select count(*) from pg_tables where schemaname = 'public' and not rowsecurity), 0::bigint,
  'RLS is enabled on every public table');

select enum_has_labels('public', 'case_lifecycle', array['allocated', 'registration_pending', 'closed', 'archived'], 'case_lifecycle labels');
select enum_has_labels('public', 'vakalatnama_status', array['pending_receipt', 'received'], 'vakalatnama_status labels');
select enum_has_labels('public', 'jawabdawa_stage', array['pending_preparation', 'prepared', 'sent_to_company', 'signed_received'], 'jawabdawa_stage labels');
select enum_has_labels('public', 'registration_status', array['not_sent', 'sent', 'received_awaiting_decision', 'transferred', 'assigned_to_other'], 'registration_status labels');
select enum_has_labels('public', 'close_reason', array['disposed', 'settled', 'withdrawn', 'other'], 'close_reason labels');
select enum_has_labels('public', 'archive_reason', array['assigned_to_other_advocate', 'no_longer_required', 'other'], 'archive_reason labels');
select enum_has_labels('public', 'company_status', array['active', 'inactive'], 'company_status labels');
select enum_has_labels('public', 'activity_event', array[
  'case_created', 'case_updated', 'vakalatnama_received', 'jawabdawa_prepared', 'jawabdawa_sent', 'jawabdawa_received',
  'registration_sent', 'registration_received', 'transferred_to_allocated', 'assigned_to_other_advocate', 'case_archived',
  'case_closed', 'case_restored', 'document_uploaded', 'document_updated', 'document_deleted', 'document_restored'], 'activity_event labels');
select enum_has_labels('public', 'notification_type', array[
  'case_added', 'vakalatnama_received', 'jawabdawa_received', 'jawabdawa_sent', 'registration_sent', 'registration_received',
  'transferred_to_allocated', 'case_archived', 'overdue_vakalatnama', 'overdue_jawabdawa', 'overdue_registration'], 'notification_type labels');

select results_eq(
  $$select code from public.document_categories where owner_id is null order by sort_order$$,
  $$values ('appointment_letter'), ('vakalatnama'), ('jawabdawa_draft'), ('jawabdawa_signed'), ('fir'), ('charge_sheet'),
           ('insurance_policy'), ('claim_form'), ('medical_documents'), ('investigation_report'), ('court_orders'), ('other_documents')$$,
  'system document categories seeded in order');

select results_eq(
  $$select public, file_size_limit, array_length(allowed_mime_types, 1) from storage.buckets where id = 'case-documents'$$,
  $$values (false, 26214400::bigint, 7)$$,
  'private case-documents bucket with 25MB limit and 7 mime types');

select results_eq(
  $$select full_name, email, phone from public.profiles where id = 'aaaaaaaa-0000-4000-8000-000000000001'$$,
  $$values ('Sec A'::text, 'sec-a@test.local'::text, '+910000000001'::text)$$,
  'auth.users insert creates profile');
select results_eq(
  $$select vakalatnama_days, jawabdawa_sent_days, registration_days from public.app_settings where owner_id = 'bbbbbbbb-0000-4000-8000-000000000002'$$,
  $$values (15, 10, 30)$$,
  'auth.users insert creates default app_settings');

-- auth.users -> profiles sync: only the changed column, phone normalised, never wiped
update auth.users set phone = null where id = 'aaaaaaaa-0000-4000-8000-000000000001';
select is((select phone from public.profiles where id = 'aaaaaaaa-0000-4000-8000-000000000001'), '+910000000001',
  'clearing the auth phone does not wipe profiles.phone');
update auth.users set email = 'sec-a2@test.local' where id = 'aaaaaaaa-0000-4000-8000-000000000001';
select results_eq($$select email, phone from public.profiles where id = 'aaaaaaaa-0000-4000-8000-000000000001'$$,
  $$values ('sec-a2@test.local'::text, '+910000000001'::text)$$, 'email change syncs only the email');
update auth.users set phone = '919000000004' where id = 'aaaaaaaa-0000-4000-8000-000000000001';
select is((select phone from public.profiles where id = 'aaaaaaaa-0000-4000-8000-000000000001'), '+919000000004',
  'GoTrue-style phone (no +) is normalised to E.164 in profiles');
select throws_ok($$update public.profiles set phone = '9876543210' where id = 'aaaaaaaa-0000-4000-8000-000000000001'$$, '23514', null,
  'profiles.phone must be E.164');

select is(
  (select count(*) from unnest(array['cases', 'vakalatnama_tracking', 'jawabdawa_tracking', 'registration_tracking',
                                    'case_documents', 'case_activity', 'notifications', 'profiles', 'app_settings']) t
    where has_table_privilege('authenticated', 'public.' || t, 'DELETE')
       or has_table_privilege('authenticated', 'public.' || t, 'TRUNCATE')),
  0::bigint, 'authenticated has no DELETE/TRUNCATE on cases or audit tables');
select is((select count(*) from pg_policies where schemaname = 'public' and tablename = 'cases' and cmd in ('DELETE', 'ALL')), 0::bigint,
  'no DELETE policy on cases');

-- ---------- user A creates data ----------
set local role authenticated;
set local request.jwt.claims to '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}';

select set_config('t.case', (public.create_case(
  '{"company_id":"aaaaaaaa-c000-4000-8000-000000000001","appointment_date":"2026-01-10","case_title":"A vs B","claimant_name":"Claimant A"}'::jsonb,
  false, false) ->> 'case_id'), true);
insert into storage.objects (bucket_id, name, owner_id, metadata) values ('case-documents',
  'aaaaaaaa-0000-4000-8000-000000000001/' || current_setting('t.case') || '/x-fir.pdf',
  'aaaaaaaa-0000-4000-8000-000000000001', '{"size":1000,"mimetype":"application/pdf"}');
select set_config('t.doc', public.register_document(
  current_setting('t.case')::uuid,
  (select id from public.document_categories where code = 'fir'),
  'fir.pdf',
  'aaaaaaaa-0000-4000-8000-000000000001/' || current_setting('t.case') || '/x-fir.pdf',
  'application/pdf', 1000)::text, true);
select set_config('t.notif', (select id::text from public.notifications limit 1), true);

select is((select count(*) from public.cases), 1::bigint, 'owner sees own case');
select is((select count(*) from public.v_case_list), 1::bigint, 'owner sees own case in v_case_list');

-- direct writes on RPC-managed tables are denied
select throws_ok($$update public.vakalatnama_tracking set status = 'received'$$, '42501', null, 'vakalatnama_tracking not directly updatable');
select throws_ok($$update public.jawabdawa_tracking set stage = 'prepared'$$, '42501', null, 'jawabdawa_tracking not directly updatable');
select throws_ok($$update public.registration_tracking set status = 'sent'$$, '42501', null, 'registration_tracking not directly updatable');
select throws_ok($$update public.cases set lifecycle = 'closed'$$, '42501', null, 'cases.lifecycle not directly updatable');
select throws_ok(
  $$insert into public.cases (case_code, company_id, appointment_date, case_title, claimant_name)
    values ('CMS-2026-99999', 'aaaaaaaa-c000-4000-8000-000000000001', '2026-01-01', 'x', 'y')$$,
  '42501', null, 'cases not directly insertable');
select throws_ok($$insert into public.case_activity (case_id, event_type, description) values (current_setting('t.case')::uuid, 'case_updated', 'x')$$,
  '42501', null, 'case_activity not directly insertable');
select throws_ok($$insert into public.notifications (type, title) values ('case_added', 'x')$$, '42501', null, 'notifications not directly insertable');
select throws_ok($$update public.case_documents set deleted_at = now()$$, '42501', null, 'case_documents not directly updatable');
select throws_ok($$select public.purge_expired_documents()$$, '42501', null, 'purge_expired_documents not executable by authenticated');
select throws_ok($$select public.generate_overdue_notifications()$$, '42501', null, 'generate_overdue_notifications not executable by authenticated');

-- no client hard deletes on cases or audit tables (would cascade to activity/documents/notifications)
select throws_ok(format($$delete from public.cases where id = %L$$, current_setting('t.case')), '42501', null,
  'client cannot hard-delete a case');
select throws_ok($$delete from public.cases$$, '42501', null, 'client cannot bulk-delete cases');
select throws_ok($$delete from public.case_activity$$, '42501', null, 'case_activity not deletable by clients');
select throws_ok($$delete from public.case_documents$$, '42501', null, 'case_documents not deletable by clients');
select throws_ok($$delete from public.notifications$$, '42501', null, 'notifications not deletable by clients');
select throws_ok($$delete from public.vakalatnama_tracking$$, '42501', null, 'vakalatnama_tracking not deletable by clients');
select throws_ok($$delete from public.jawabdawa_tracking$$, '42501', null, 'jawabdawa_tracking not deletable by clients');
select throws_ok($$delete from public.registration_tracking$$, '42501', null, 'registration_tracking not deletable by clients');
select throws_ok($$delete from public.profiles$$, '42501', null, 'profiles not deletable by clients');
select throws_ok($$delete from public.app_settings$$, '42501', null, 'app_settings not deletable by clients');
select results_eq(
  format($$select (select count(*) from public.cases where id = %1$L), (select count(*) from public.case_activity where case_id = %1$L),
                  (select count(*) from public.case_documents where case_id = %1$L)$$, current_setting('t.case')),
  $$values (1::bigint, 2::bigint, 1::bigint)$$,
  'case, its activity and documents survive the delete attempts');

-- profiles.phone is RPC-only (set_profile_phone normalises to E.164)
select throws_ok($$update public.profiles set phone = '+911111111111'$$, '42501', null, 'profiles.phone not directly updatable');
select lives_ok($$update public.profiles set full_name = 'Sec A Renamed'$$, 'profiles.full_name still updatable');
select is(public.set_profile_phone(' 098765-00001 '), '+919876500001', 'set_profile_phone normalises 0-prefixed 10 digits to +91');
select throws_like($$select public.set_profile_phone('12345')$$, 'VALIDATION:%', 'set_profile_phone rejects invalid numbers');

-- companies: case-insensitive unique name per owner; delete blocked while cases exist
select throws_ok($$insert into public.companies (name) values ('  ACME insurance ')$$, '23505', null, 'company name unique per owner (case-insensitive)');
select throws_ok($$delete from public.companies where id = 'aaaaaaaa-c000-4000-8000-000000000001'$$, '23503', null, 'company delete blocked when cases exist');

-- document categories
select lives_ok($$insert into public.document_categories (name) values ('Sec A custom')$$, 'user can add custom category');
select throws_ok($$insert into public.document_categories (name, code) values ('Fake', 'fake')$$, '42501', null, 'user cannot set category code');
with u as (update public.document_categories set name = 'Hacked' where owner_id is null returning 1)
select is(count(*), 0::bigint, 'system categories are not updatable') from u;

-- storage policies
select lives_ok(
  $$insert into storage.objects (bucket_id, name, owner_id) values ('case-documents', 'aaaaaaaa-0000-4000-8000-000000000001/c/file.pdf', 'aaaaaaaa-0000-4000-8000-000000000001')$$,
  'can write object in own folder');
select throws_ok(
  $$insert into storage.objects (bucket_id, name) values ('case-documents', 'bbbbbbbb-0000-4000-8000-000000000002/c/file.pdf')$$,
  '42501', null, 'cannot write object into another user''s folder');

-- ---------- user B: isolation ----------
set local request.jwt.claims to '{"sub":"bbbbbbbb-0000-4000-8000-000000000002","role":"authenticated"}';

select is((select count(*) from public.cases), 0::bigint, 'other user sees 0 cases');
select is((select count(*) from public.companies), 0::bigint, 'other user sees 0 companies');
select is((select count(*) from public.case_documents), 0::bigint, 'other user sees 0 documents');
select is((select count(*) from public.notifications), 0::bigint, 'other user sees 0 notifications');
select is((select count(*) from public.case_activity) + (select count(*) from public.v_case_list)
          + (select count(*) from public.document_categories where owner_id is not null)
          + (select count(*) from storage.objects where bucket_id = 'case-documents'),
  0::bigint, 'other user sees 0 activity / view rows / custom categories / objects');
with u as (update public.companies set remarks = 'x' returning 1)
select is(count(*), 0::bigint, 'other user cannot update foreign company') from u;

select throws_like(format($$select public.mark_vakalatnama_received(%L)$$, current_setting('t.case')), 'NOT_FOUND:%',
  'other user cannot run transitions on foreign case');
select throws_like(format($$select public.archive_case(%L, 'other')$$, current_setting('t.case')), 'NOT_FOUND:%',
  'other user cannot archive foreign case');
select throws_like(format($$select public.update_case(%L, '{"case_title":"pwned"}')$$, current_setting('t.case')), 'NOT_FOUND:%',
  'other user cannot update foreign case');
select throws_like(format($$select public.soft_delete_document(%L)$$, current_setting('t.doc')), 'NOT_FOUND:%',
  'other user cannot delete foreign document');
select throws_like(format($$select public.mark_notification_read(%L)$$, current_setting('t.notif')), 'NOT_FOUND:%',
  'other user cannot mark foreign notification');

-- ---------- anon ----------
reset role;
set local role anon;
select throws_ok($$select public.get_dashboard()$$, '42501', null, 'anon cannot execute RPCs');
select throws_ok($$select count(*) from public.cases$$, '42501', null, 'anon cannot read tables');

select * from finish();
rollback;
