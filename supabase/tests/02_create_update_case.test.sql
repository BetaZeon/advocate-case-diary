-- create_case / update_case: validation, inactive company, duplicates, registration-at-creation, logging.
begin;
create extension if not exists pgtap with schema extensions;
select plan(45);

insert into auth.users (id, email, aud, role) values
  ('aaaaaaaa-0000-4000-8000-0000000000c1', 'cc-a@test.local', 'authenticated', 'authenticated');
insert into public.companies (id, owner_id, name, status) values
  ('aaaaaaaa-c000-4000-8000-0000000000c1', 'aaaaaaaa-0000-4000-8000-0000000000c1', 'Active Co', 'active'),
  ('aaaaaaaa-c000-4000-8000-0000000000c2', 'aaaaaaaa-0000-4000-8000-0000000000c1', 'Other Co', 'active'),
  ('aaaaaaaa-c000-4000-8000-0000000000c3', 'aaaaaaaa-0000-4000-8000-0000000000c1', 'Dormant Co', 'inactive');

set local role authenticated;
set local request.jwt.claims to '{"sub":"aaaaaaaa-0000-4000-8000-0000000000c1","role":"authenticated"}';

-- ---------- validation ----------
select throws_like($$select public.create_case('{"appointment_date":"2026-01-01","case_title":"Title","claimant_name":"Ram"}', false, false)$$,
  'VALIDATION: company_id is required', 'company_id mandatory');
select throws_like($$select public.create_case('{"company_id":"aaaaaaaa-c000-4000-8000-0000000000c1","case_title":"Title","claimant_name":"Ram"}', false, false)$$,
  'VALIDATION: appointment_date is required', 'appointment_date mandatory');
select throws_like($$select public.create_case('{"company_id":"aaaaaaaa-c000-4000-8000-0000000000c1","appointment_date":"2026-01-01","case_title":"   ","claimant_name":"Ram"}', false, false)$$,
  'VALIDATION: case_title is required', 'case_title mandatory (blank rejected)');
select throws_like($$select public.create_case('{"company_id":"aaaaaaaa-c000-4000-8000-0000000000c1","appointment_date":"2026-01-01","case_title":"Title"}', false, false)$$,
  'VALIDATION: claimant_name is required', 'claimant_name mandatory');
select throws_like($$select public.create_case('{"company_id":"aaaaaaaa-c000-4000-8000-0000000000c1","appointment_date":"2026-02-30","case_title":"Title","claimant_name":"Ram"}', false, false)$$,
  'VALIDATION: appointment_date has an invalid value', 'invalid date rejected');
select throws_like($$select public.create_case('{"company_id":"aaaaaaaa-c000-4000-8000-0000000000c1","appointment_date":"2026-01-01","case_title":"Title","claimant_name":"Ram","claim_amount":-5}', false, false)$$,
  'VALIDATION: claim_amount%', 'negative claim amount rejected');
select throws_like($$select public.create_case('{"company_id":"aaaaaaaa-c000-4000-8000-0000000000c3","appointment_date":"2026-01-01","case_title":"Title","claimant_name":"Ram"}', false, false)$$,
  'COMPANY_INACTIVE:%', 'inactive company rejected');
select throws_like($$select public.create_case('{"company_id":"00000000-0000-4000-8000-000000000000","appointment_date":"2026-01-01","case_title":"Title","claimant_name":"Ram"}', false, false)$$,
  'NOT_FOUND:%', 'unknown company rejected');

-- ---------- happy path ----------
select set_config('t.r1', public.create_case(jsonb_build_object(
  'company_id', 'aaaaaaaa-c000-4000-8000-0000000000c1', 'appointment_ref_no', ' REF/001 ', 'appointment_date', '2026-03-01',
  'case_title', 'Ram Kumar vs. Shyam', 'claimant_name', 'Ram Kumar', 'claim_number', 'CLM-77',
  'vehicle_reg_no', 'up32 ab 1234', 'claim_amount', 150000, 'lifecycle', 'closed', 'owner_id', '00000000-0000-0000-0000-000000000000'
), false, false)::text, true);
select set_config('t.c1', current_setting('t.r1')::jsonb ->> 'case_id', true);

select is(current_setting('t.r1')::jsonb ->> 'status', 'created', 'create_case returns status created');
select matches(current_setting('t.r1')::jsonb ->> 'case_code', '^CMS-' || to_char(now(), 'YYYY') || '-[0-9]{5}$', 'case_code format CMS-YYYY-NNNNN');
select results_eq(
  format($$select lifecycle::text, appointment_ref_no, vehicle_reg_no, claim_amount, owner_id from public.cases where id = %L$$, current_setting('t.c1')),
  $$values ('allocated'::text, 'REF/001'::text, 'UP32AB1234'::text, 150000.00::numeric, 'aaaaaaaa-0000-4000-8000-0000000000c1'::uuid)$$,
  'case stored normalized; lifecycle/owner keys in input ignored');
select results_eq(
  format($$select v.status::text, j.stage::text, r.status::text, r.sent_at is null
             from public.vakalatnama_tracking v join public.jawabdawa_tracking j using (case_id)
             join public.registration_tracking r using (case_id) where case_id = %L$$, current_setting('t.c1')),
  $$values ('pending_receipt'::text, 'pending_preparation'::text, 'not_sent'::text, true)$$,
  'three tracking rows created with initial states');
select is((select count(*) from public.case_activity where case_id = current_setting('t.c1')::uuid and event_type = 'case_created'), 1::bigint,
  'case_created activity logged');
select is((select count(*) from public.notifications where case_id = current_setting('t.c1')::uuid and type = 'case_added'), 1::bigint,
  'case_added notification created');
select ok(exists(select 1 from public.v_vakalatnama_pending where id = current_setting('t.c1')::uuid), 'new case in vakalatnama_pending');
select ok(exists(select 1 from public.v_jawabdawa_to_send where id = current_setting('t.c1')::uuid), 'new case in jawabdawa_to_send');
select ok(not exists(select 1 from public.v_jawabdawa_pending where id = current_setting('t.c1')::uuid), 'new case not in jawabdawa_pending');
select ok(exists(select 1 from public.v_my_allocated where id = current_setting('t.c1')::uuid), 'new case in my_allocated');

-- ---------- duplicates ----------
select set_config('t.d1', public.create_case(jsonb_build_object(
  'company_id', 'aaaaaaaa-c000-4000-8000-0000000000c1', 'appointment_ref_no', 'ref/001', 'appointment_date', '2026-03-02',
  'case_title', 'Duplicate one', 'claimant_name', 'Someone'), false, false)::text, true);
select is(current_setting('t.d1')::jsonb ->> 'status', 'duplicate', 'duplicate detected by appointment_ref_no (case-insensitive, trimmed)');
select is(current_setting('t.d1')::jsonb #>> '{duplicates,0,match}', 'appointment_ref_no', 'duplicate match = appointment_ref_no');
select is(current_setting('t.d1')::jsonb #>> '{duplicates,0,id}', current_setting('t.c1'), 'duplicate lists the existing case');

select set_config('t.d2', public.create_case(jsonb_build_object(
  'company_id', 'aaaaaaaa-c000-4000-8000-0000000000c1', 'claim_number', ' clm-77', 'appointment_date', '2026-03-02',
  'case_title', 'Duplicate two', 'claimant_name', 'Someone'), false, false)::text, true);
select is(current_setting('t.d2')::jsonb #>> '{duplicates,0,match}', 'claim_number', 'duplicate detected by claim_number');
select is((select count(*) from public.cases), 1::bigint, 'duplicate result inserts nothing');

select is(public.create_case(jsonb_build_object(
  'company_id', 'aaaaaaaa-c000-4000-8000-0000000000c2', 'appointment_ref_no', 'REF/001', 'appointment_date', '2026-03-02',
  'case_title', 'Same ref other company', 'claimant_name', 'Someone'), false, false) ->> 'status', 'created',
  'same ref in a different company is not a duplicate');
select is(public.create_case(jsonb_build_object(
  'company_id', 'aaaaaaaa-c000-4000-8000-0000000000c1', 'appointment_ref_no', 'REF/001', 'appointment_date', '2026-03-02',
  'case_title', 'Override duplicate', 'claimant_name', 'Someone'), false, true) ->> 'status', 'created',
  'p_allow_duplicate overrides');
select is((select count(*) from public.cases), 3::bigint, 'override inserted the case');

-- ---------- registration at creation ----------
select set_config('t.c2', public.create_case(jsonb_build_object(
  'company_id', 'aaaaaaaa-c000-4000-8000-0000000000c2', 'appointment_date', '2026-03-05',
  'case_title', 'Registration case', 'claimant_name', 'Reg Claimant'), true, false) ->> 'case_id', true);
select results_eq(
  format($$select c.lifecycle::text, r.status::text, r.sent_at is not null from public.cases c
             join public.registration_tracking r on r.case_id = c.id where c.id = %L$$, current_setting('t.c2')),
  $$values ('registration_pending'::text, 'sent'::text, true)$$,
  'p_needs_registration => registration_pending / sent');
select is((select array_agg(event_type::text order by event_type::text) from public.case_activity where case_id = current_setting('t.c2')::uuid),
  array['case_created', 'registration_sent'], 'case_created + registration_sent activity');
select is((select array_agg(type::text order by type::text) from public.notifications where case_id = current_setting('t.c2')::uuid),
  array['case_added', 'registration_sent'], 'case_added + registration_sent notifications');
select ok(exists(select 1 from public.v_registration_pending where id = current_setting('t.c2')::uuid)
          and not exists(select 1 from public.v_vakalatnama_pending where id = current_setting('t.c2')::uuid)
          and not exists(select 1 from public.v_jawabdawa_to_send where id = current_setting('t.c2')::uuid),
  'registration-pending case only in registration queue');

-- ---------- update_case ----------
select lives_ok(format($$select public.update_case(%L, '{"case_title":"Ram Kumar vs. Shyam Lal","district":"Lucknow","lifecycle":"closed","claim_amount":"150000"}')$$,
  current_setting('t.c1')), 'update_case applies patch');
select results_eq(format($$select case_title, district, lifecycle::text from public.cases where id = %L$$, current_setting('t.c1')),
  $$values ('Ram Kumar vs. Shyam Lal'::text, 'Lucknow'::text, 'allocated'::text)$$, 'descriptive fields updated, lifecycle ignored');
select is((select metadata -> 'fields' from public.case_activity where case_id = current_setting('t.c1')::uuid and event_type = 'case_updated'),
  '["case_title", "district"]'::jsonb, 'case_updated lists only changed fields');
select is((select metadata #>> '{changes,case_title,old}' from public.case_activity where case_id = current_setting('t.c1')::uuid and event_type = 'case_updated'),
  'Ram Kumar vs. Shyam', 'case_updated records old value');
select throws_like(format($$select public.update_case(%L, '{"company_id":"aaaaaaaa-c000-4000-8000-0000000000c3"}')$$, current_setting('t.c1')),
  'COMPANY_INACTIVE:%', 'update_case rejects move to inactive company');
select throws_like(format($$select public.update_case(%L, '{"claimant_name":""}')$$, current_setting('t.c1')),
  'VALIDATION:%', 'update_case rejects clearing a mandatory field');
-- ---------- update_case duplicate check (same rule as create_case) ----------
select set_config('t.u1', public.create_case(jsonb_build_object(
  'company_id', 'aaaaaaaa-c000-4000-8000-0000000000c1', 'appointment_ref_no', 'U-1', 'claim_number', 'UC-1',
  'appointment_date', '2026-03-03', 'case_title', 'Unique case', 'claimant_name', 'Someone'), false, false) ->> 'case_id', true);
select throws_like(format($$select public.update_case(%L, '{"appointment_ref_no":" ref/001 "}')$$, current_setting('t.u1')),
  'DUPLICATE: ' || (select case_code from public.cases where id = current_setting('t.c1')::uuid) || '%',
  'changing appointment_ref_no to an existing one raises DUPLICATE with the matching case codes');
select is((select appointment_ref_no from public.cases where id = current_setting('t.u1')::uuid), 'U-1', 'rejected duplicate edit is rolled back');
select throws_like(format($$select public.update_case(%L, '{"claim_number":"clm-77"}')$$, current_setting('t.u1')),
  'DUPLICATE: %', 'changing claim_number to an existing one raises DUPLICATE');
select lives_ok(format($$select public.update_case(%L, '{"claim_number":"clm-77"}', true)$$, current_setting('t.u1')),
  'p_allow_duplicate lets the duplicate edit through');
select is((select (metadata ->> 'allowed_duplicate')::boolean from public.case_activity
            where case_id = current_setting('t.u1')::uuid and event_type = 'case_updated'), true, 'allowed duplicate is logged');
select lives_ok(format($$select public.update_case(%L, '{"case_title":"Override duplicate (edited)"}')$$,
  (select id from public.cases where case_title = 'Override duplicate')),
  'editing other fields of an existing duplicate does not raise');
select throws_like(format($$select public.update_case(%L, '{"company_id":"aaaaaaaa-c000-4000-8000-0000000000c2"}')$$, current_setting('t.c1')),
  'DUPLICATE: %', 'moving a case into a company with the same ref raises DUPLICATE');
select lives_ok(format($$select public.update_case(%L, '{"company_id":"aaaaaaaa-c000-4000-8000-0000000000c2"}', true)$$, current_setting('t.c1')),
  'update_case moves case to another active company (duplicate allowed)');
select is((select company_name from public.v_case_list where id = current_setting('t.c1')::uuid), 'Other Co', 'company change visible in view');

select * from finish();
rollback;
