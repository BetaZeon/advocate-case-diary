-- get_dashboard, search_cases, get_report, notifications RPCs, overdue job, ageing thresholds.
begin;
create extension if not exists pgtap with schema extensions;
select plan(33);

create function public._t(p_name text) returns uuid language sql stable as $$ select current_setting('t.' || p_name)::uuid $$;
grant execute on function public._t(text) to authenticated;

insert into auth.users (id, email, aud, role) values
  ('aaaaaaaa-0000-4000-8000-0000000000f1', 'rd-a@test.local', 'authenticated', 'authenticated');
insert into public.companies (id, owner_id, name) values
  ('aaaaaaaa-c000-4000-8000-0000000000f1', 'aaaaaaaa-0000-4000-8000-0000000000f1', 'Read Co'),
  ('aaaaaaaa-c000-4000-8000-0000000000f2', 'aaaaaaaa-0000-4000-8000-0000000000f1', 'Second Co');

set local role authenticated;
set local request.jwt.claims to '{"sub":"aaaaaaaa-0000-4000-8000-0000000000f1","role":"authenticated"}';

-- c1: allocated, appointment 20 days ago (vakalatnama + jawabdawa_to_send overdue)
select set_config('t.c1', public.create_case(jsonb_build_object('company_id', 'aaaaaaaa-c000-4000-8000-0000000000f1',
  'appointment_date', (current_date - 20)::text, 'case_title', 'Ramesh Yadav vs. Shiv Roadways', 'claimant_name', 'Ramesh Yadav',
  'vehicle_reg_no', 'UP32 AB 1234', 'claim_number', 'CLM-9001'), false, false) ->> 'case_id', true);
-- c2: registration pending, other company
select set_config('t.c2', public.create_case(jsonb_build_object('company_id', 'aaaaaaaa-c000-4000-8000-0000000000f2',
  'appointment_date', (current_date - 3)::text, 'case_title', 'Sunita Devi vs. Gupta Logistics', 'claimant_name', 'Sunita Devi'), true, false) ->> 'case_id', true);
-- c3: closed
select set_config('t.c3', public.create_case(jsonb_build_object('company_id', 'aaaaaaaa-c000-4000-8000-0000000000f1',
  'appointment_date', (current_date - 40)::text, 'case_title', 'Irfan vs. Bharat Carriers', 'claimant_name', 'Mohd Irfan'), false, false) ->> 'case_id', true);
select public.close_case(_t('c3'), 'settled');

-- ---------- views / thresholds ----------
select results_eq(format($$select days_pending, is_overdue from public.v_vakalatnama_pending where id = %L$$, _t('c1')),
  $$values (20, true)$$, 'vakalatnama days_pending from appointment_date, overdue > 15');
select results_eq(format($$select days_pending, is_overdue from public.v_case_list where id = %L$$, _t('c1')),
  $$values (null::integer, false)$$, 'v_case_list has null days_pending / false is_overdue');

-- ---------- dashboard ----------
select set_config('t.dash', public.get_dashboard()::text, true);
select is((select array_agg(k order by k) from jsonb_object_keys(current_setting('t.dash')::jsonb) k),
  array['company_distribution', 'counts', 'overdue', 'recent_added', 'recent_documents', 'recent_updated'], 'dashboard top-level keys');
select is(current_setting('t.dash')::jsonb -> 'counts',
  '{"total":3,"active":2,"my_allocated":1,"vakalatnama_pending":1,"jawabdawa_pending":0,"jawabdawa_to_send":1,
    "registration_pending":1,"registration_awaiting_decision":0,"archived":1,"overdue":2,"unread_notifications":4}'::jsonb,
  'dashboard counts');
select is((select array_agg(e ->> 'queue' order by e ->> 'queue') from jsonb_array_elements(current_setting('t.dash')::jsonb -> 'overdue') e),
  array['jawabdawa_to_send', 'vakalatnama_pending'], 'dashboard overdue items tagged with queue');
select is(jsonb_array_length(current_setting('t.dash')::jsonb -> 'recent_added'), 3, 'recent_added');
select ok((current_setting('t.dash')::jsonb #> '{recent_added,0}') ?& array['id', 'case_code', 'company_name', 'last_updated_at', 'days_pending', 'is_overdue'],
  'recent_added items are CaseListItem');
select is(current_setting('t.dash')::jsonb -> 'company_distribution',
  '[{"company_id":"aaaaaaaa-c000-4000-8000-0000000000f1","company_name":"Read Co","active":1,"total":2},
    {"company_id":"aaaaaaaa-c000-4000-8000-0000000000f2","company_name":"Second Co","active":1,"total":1}]'::jsonb,
  'company distribution');

-- ---------- search ----------
select is((select array_agg(case_code) from public.search_cases('ramesh')), (select array_agg(case_code) from public.cases where id = _t('c1')),
  'search by claimant (case-insensitive partial)');
select is((select count(*) from public.search_cases('up32ab')), 1::bigint, 'search vehicle without spaces');
select is((select count(*) from public.search_cases('up 32-ab 12')), 1::bigint, 'search vehicle with spaces/hyphens');
select is((select count(*) from public.search_cases('second co')), 1::bigint, 'search by company name');
select is((select count(*) from public.search_cases('clm-9001')), 1::bigint, 'search by claim number');
select is((select count(*) from public.search_cases('100%')), 0::bigint, 'LIKE wildcards escaped');
select is((select count(*) from public.search_cases(null, '{"lifecycle":["allocated","closed"]}')), 2::bigint, 'lifecycle array filter');
select is((select count(*) from public.search_cases(null, '{"company_id":"aaaaaaaa-c000-4000-8000-0000000000f2"}')), 1::bigint, 'company filter');
select is((select count(*) from public.search_cases(null, jsonb_build_object('appointment_from', (current_date - 25)::text))), 2::bigint, 'appointment_from filter');
select is((select distinct total_count from public.search_cases(null, '{}', 1, 0)), 3::bigint, 'total_count ignores limit');
select is((select count(*) from public.search_cases(null, '{}', 1, 0)), 1::bigint, 'limit applied');
select is((select array_agg(case_code order by last_updated_at desc) from public.search_cases(null)),
  (select array_agg(case_code) from public.search_cases(null)), 'ordered by last_updated_at desc');

-- ---------- reports ----------
select is((select count(*) from unnest(array['total_cases', 'company_wise', 'vakalatnama_pending', 'jawabdawa_pending', 'jawabdawa_to_send',
           'registration_pending', 'archived_cases', 'month_wise_allocation', 'ageing']) r(t)
           where (public.get_report(t) ?& array['title', 'generated_at', 'filters', 'columns', 'rows'])
             and jsonb_array_length(public.get_report(t) -> 'columns') > 0
             and jsonb_typeof(public.get_report(t) -> 'rows') = 'array'), 9::bigint, 'get_report returns ReportData for all 9 types');
select is(jsonb_array_length(public.get_report('total_cases') -> 'rows'), 3, 'total_cases rows');
select is(jsonb_array_length(public.get_report('total_cases', current_date - 25, current_date) -> 'rows'), 2, 'date filter on appointment_date');
select is(public.get_report('total_cases', null, null, 'aaaaaaaa-c000-4000-8000-0000000000f2') #>> '{filters,company_name}', 'Second Co', 'company filter echoed');
select is(public.get_report('company_wise') #> '{rows,0}',
  '{"company_name":"Read Co","company_status":"Active","total":2,"allocated":1,"registration_pending":0,"closed":1,"archived":0}'::jsonb, 'company_wise row');
select is(jsonb_array_length(public.get_report('ageing') -> 'rows'), 2, 'ageing lists overdue items across queues');
select is(public.get_report('archived_cases') #>> '{rows,0,reason}', 'Settled', 'archived report uses human labels');
select throws_like($$select public.get_report('nope')$$, 'VALIDATION:%', 'unknown report rejected');

-- ---------- notifications ----------
select lives_ok(format($$select public.mark_notification_read(%L)$$, (select id from public.notifications order by created_at limit 1)), 'mark_notification_read');
select is(public.mark_all_notifications_read(), 3, 'mark_all_notifications_read returns count of newly read');

-- settings threshold changes overdue flag
update public.app_settings set vakalatnama_days = 30;
select is((select is_overdue from public.v_vakalatnama_pending where id = _t('c1')), false, 'owner threshold respected');

-- ---------- overdue job (postgres / cron) ----------
reset role;
select is((select public.generate_overdue_notifications() > 0), true, 'overdue job inserts notifications');
select is(public.generate_overdue_notifications(), 0, 'overdue job is idempotent per day (dedupe)');

select * from finish();
rollback;
