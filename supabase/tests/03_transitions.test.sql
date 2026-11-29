-- State machine: every allowed transition, blocked transitions, queue membership, activity + notifications.
begin;
create extension if not exists pgtap with schema extensions;
select plan(94);

-- test-only helpers (rolled back with the transaction)
create function public._t(p_name text) returns uuid language sql stable as $$ select current_setting('t.' || p_name)::uuid $$;
create function public._t_state(p_id uuid) returns text language sql stable as $$
  select lifecycle || '/' || vakalatnama_status || '/' || jawabdawa_stage || '/' || registration_status
    from public.v_case_list where id = p_id $$;
create function public._t_queues(p_id uuid) returns text language sql stable as $$
  select concat_ws(',',
    case when exists (select 1 from public.v_my_allocated where id = p_id) then 'my_allocated' end,
    case when exists (select 1 from public.v_vakalatnama_pending where id = p_id) then 'vakalatnama_pending' end,
    case when exists (select 1 from public.v_jawabdawa_to_send where id = p_id) then 'jawabdawa_to_send' end,
    case when exists (select 1 from public.v_jawabdawa_pending where id = p_id) then 'jawabdawa_pending' end,
    case when exists (select 1 from public.v_registration_pending where id = p_id) then 'registration_pending' end,
    case when exists (select 1 from public.v_archived where id = p_id) then 'archived' end) $$;
create function public._t_new_case(p_title text, p_reg boolean default false) returns text language sql as $$
  select public.create_case(jsonb_build_object('company_id', 'aaaaaaaa-c000-4000-8000-0000000000e1',
    'appointment_date', (current_date - 5)::text, 'case_title', p_title, 'claimant_name', 'Claimant ' || p_title), p_reg, false) ->> 'case_id' $$;
grant execute on function public._t(text), public._t_state(uuid), public._t_queues(uuid), public._t_new_case(text, boolean) to authenticated;

insert into auth.users (id, email, aud, role) values
  ('aaaaaaaa-0000-4000-8000-0000000000e1', 'tr-a@test.local', 'authenticated', 'authenticated');
insert into public.companies (id, owner_id, name) values
  ('aaaaaaaa-c000-4000-8000-0000000000e1', 'aaaaaaaa-0000-4000-8000-0000000000e1', 'Transition Co');

set local role authenticated;
set local request.jwt.claims to '{"sub":"aaaaaaaa-0000-4000-8000-0000000000e1","role":"authenticated"}';

select set_config('t.c1', public._t_new_case('Case One'), true);
select set_config('t.c2', public._t_new_case('Case Two'), true);
select set_config('t.c3', public._t_new_case('Case Three'), true);
select set_config('t.c4', public._t_new_case('Case Four'), true);

-- ================= c1: allocated main path =================
select is(public._t_state(_t('c1')), 'allocated/pending_receipt/pending_preparation/not_sent', 'c1 initial state');
select is(public._t_queues(_t('c1')), 'my_allocated,vakalatnama_pending,jawabdawa_to_send', 'c1 initial queues');

select throws_like(format($$select public.mark_jawabdawa_received(%L)$$, _t('c1')), 'INVALID_TRANSITION:%', 'jawabdawa_received blocked before sent');
select throws_like(format($$select public.mark_registration_received(%L)$$, _t('c1')), 'INVALID_TRANSITION:%', 'registration_received blocked when allocated');
select throws_like(format($$select public.transfer_to_allocated(%L)$$, _t('c1')), 'INVALID_TRANSITION:%', 'transfer blocked when allocated');
select throws_like(format($$select public.assign_to_other_advocate(%L)$$, _t('c1')), 'INVALID_TRANSITION:%', 'assign_to_other blocked when allocated');
select throws_like(format($$select public.restore_case(%L)$$, _t('c1')), 'INVALID_TRANSITION:%', 'restore blocked when allocated');
select throws_like(format($$select public.mark_vakalatnama_received(%L, now() + interval '3 days')$$, _t('c1')), 'VALIDATION:%', 'future date rejected');

select lives_ok(format($$select public.mark_vakalatnama_received(%L, now() - interval '1 day', 'DTDC', 'D123', 'ok')$$, _t('c1')), 'mark_vakalatnama_received');
select is(public._t_state(_t('c1')), 'allocated/received/pending_preparation/not_sent', 'vakalatnama received');
select results_eq(format($$select courier_name, courier_ref, received_at::date from public.vakalatnama_tracking where case_id = %L$$, _t('c1')),
  $$values ('DTDC'::text, 'D123'::text, (now() - interval '1 day')::date)$$, 'vakalatnama courier details stored');
select is(public._t_queues(_t('c1')), 'my_allocated,jawabdawa_to_send', 'left vakalatnama queue');
select throws_like(format($$select public.mark_vakalatnama_received(%L)$$, _t('c1')), 'INVALID_TRANSITION:%', 'vakalatnama received twice blocked');

select lives_ok(format($$select public.mark_jawabdawa_prepared(%L)$$, _t('c1')), 'mark_jawabdawa_prepared');
select is(public._t_state(_t('c1')), 'allocated/received/prepared/not_sent', 'jawabdawa prepared');
select is(public._t_queues(_t('c1')), 'my_allocated,jawabdawa_to_send', 'prepared still in jawabdawa_to_send');
select throws_like(format($$select public.mark_jawabdawa_prepared(%L)$$, _t('c1')), 'INVALID_TRANSITION:%', 'prepared twice blocked');

select lives_ok(format($$select public.mark_jawabdawa_sent(%L, null, 'Blue Dart', 'BD1')$$, _t('c1')), 'mark_jawabdawa_sent from prepared');
select is(public._t_state(_t('c1')), 'allocated/received/sent_to_company/not_sent', 'jawabdawa sent');
select is(public._t_queues(_t('c1')), 'my_allocated,jawabdawa_pending', 'moved to jawabdawa_pending');
select is((select days_pending from public.v_jawabdawa_pending where id = _t('c1')), 0, 'jawabdawa_pending days from sent_at');
select throws_like(format($$select public.mark_jawabdawa_sent(%L)$$, _t('c1')), 'INVALID_TRANSITION:%', 'sent twice blocked');

select lives_ok(format($$select public.mark_jawabdawa_received(%L, null, 'Blue Dart', 'BD2')$$, _t('c1')), 'mark_jawabdawa_received');
select is(public._t_state(_t('c1')), 'allocated/received/signed_received/not_sent', 'signed copy received');
select is(public._t_queues(_t('c1')), 'my_allocated', 'only in my_allocated');
select throws_like(format($$select public.mark_jawabdawa_received(%L)$$, _t('c1')), 'INVALID_TRANSITION:%', 'received twice blocked');

select throws_like(format($$select public.close_case(%L, null)$$, _t('c1')), 'VALIDATION:%', 'close requires reason');
select lives_ok(format($$select public.close_case(%L, 'disposed', 'Award passed')$$, _t('c1')), 'close_case');
select results_eq(format($$select lifecycle::text, previous_lifecycle::text, close_reason::text, closed_at is not null, status_note from public.cases where id = %L$$, _t('c1')),
  $$values ('closed'::text, 'allocated'::text, 'disposed'::text, true, 'Award passed'::text)$$, 'closed effects');
select is(public._t_queues(_t('c1')), 'archived', 'closed case in archived queue');
select throws_like(format($$select public.close_case(%L, 'settled')$$, _t('c1')), 'INVALID_TRANSITION:%', 'close twice blocked');
select throws_like(format($$select public.send_for_registration(%L)$$, _t('c1')), 'INVALID_TRANSITION:%', 'send_for_registration blocked when closed');

select lives_ok(format($$select public.archive_case(%L, 'no_longer_required')$$, _t('c1')), 'archive_case from closed');
select results_eq(format($$select lifecycle::text, previous_lifecycle::text, archive_reason::text, close_reason::text from public.cases where id = %L$$, _t('c1')),
  $$values ('archived'::text, 'closed'::text, 'no_longer_required'::text, 'disposed'::text)$$, 'archived from closed keeps close reason');
select throws_like(format($$select public.archive_case(%L, 'other')$$, _t('c1')), 'INVALID_TRANSITION:%', 'archive twice blocked');

select lives_ok(format($$select public.restore_case(%L)$$, _t('c1')), 'restore archived -> previous lifecycle');
select results_eq(format($$select lifecycle::text, archive_reason::text, archived_at, close_reason::text from public.cases where id = %L$$, _t('c1')),
  $$values ('closed'::text, null::text, null::timestamptz, 'disposed'::text)$$, 'restored to closed, archive fields cleared');
select lives_ok(format($$select public.restore_case(%L)$$, _t('c1')), 'restore closed -> allocated');
select results_eq(format($$select lifecycle::text, close_reason::text, closed_at, previous_lifecycle::text from public.cases where id = %L$$, _t('c1')),
  $$values ('allocated'::text, null::text, null::timestamptz, null::text)$$, 'restored to allocated, close fields cleared');

select is((select array_agg(distinct event_type::text order by event_type::text) from public.case_activity where case_id = _t('c1')),
  array['case_archived', 'case_closed', 'case_created', 'case_restored', 'jawabdawa_prepared', 'jawabdawa_received', 'jawabdawa_sent', 'vakalatnama_received'],
  'c1 activity events');
select is((select array_agg(distinct type::text order by type::text) from public.notifications where case_id = _t('c1')),
  array['case_added', 'case_archived', 'jawabdawa_received', 'jawabdawa_sent', 'vakalatnama_received'],
  'c1 notifications');
select is((select metadata ->> 'courier_ref' from public.case_activity where case_id = _t('c1') and event_type = 'jawabdawa_sent'), 'BD1',
  'activity metadata carries courier details');

-- ================= c2: sent straight from pending_preparation =================
select lives_ok(format($$select public.mark_jawabdawa_sent(%L, now() - interval '12 days')$$, _t('c2')), 'mark_jawabdawa_sent from pending_preparation');
select results_eq(format($$select stage::text, prepared_at = sent_at from public.jawabdawa_tracking where case_id = %L$$, _t('c2')),
  $$values ('sent_to_company'::text, true)$$, 'prepared_at defaults to sent_at');
select throws_like(format($$select public.mark_jawabdawa_prepared(%L)$$, _t('c2')), 'INVALID_TRANSITION:%', 'prepared blocked after sent');
select results_eq(format($$select days_pending, is_overdue from public.v_jawabdawa_pending where id = %L$$, _t('c2')),
  $$values (12, true)$$, 'jawabdawa_pending overdue after 10 days');
select is(public._t_queues(_t('c2')), 'my_allocated,vakalatnama_pending,jawabdawa_pending', 'c2 queues');

-- ================= c3: registration path =================
select lives_ok(format($$select public.send_for_registration(%L, null, 'sent to RO')$$, _t('c3')), 'send_for_registration from not_sent');
select is(public._t_state(_t('c3')), 'registration_pending/pending_receipt/pending_preparation/sent', 'registration sent');
select is(public._t_queues(_t('c3')), 'registration_pending', 'registration-pending case excluded from doc queues');
select throws_like(format($$select public.send_for_registration(%L)$$, _t('c3')), 'INVALID_TRANSITION:%', 'send twice blocked');
select throws_like(format($$select public.mark_vakalatnama_received(%L)$$, _t('c3')), 'INVALID_TRANSITION:%', 'vakalatnama blocked while registration pending');
select throws_like(format($$select public.mark_jawabdawa_sent(%L)$$, _t('c3')), 'INVALID_TRANSITION:%', 'jawabdawa blocked while registration pending');
select throws_like(format($$select public.close_case(%L, 'other')$$, _t('c3')), 'INVALID_TRANSITION:%', 'close blocked while registration pending');
select throws_like(format($$select public.transfer_to_allocated(%L)$$, _t('c3')), 'INVALID_TRANSITION:%', 'transfer blocked before received');

select lives_ok(format($$select public.mark_registration_received(%L)$$, _t('c3')), 'mark_registration_received');
select is(public._t_state(_t('c3')), 'registration_pending/pending_receipt/pending_preparation/received_awaiting_decision', 'awaiting decision');
select throws_like(format($$select public.mark_registration_received(%L)$$, _t('c3')), 'INVALID_TRANSITION:%', 'registration received twice blocked');

select lives_ok(format($$select public.transfer_to_allocated(%L, 'confirmed')$$, _t('c3')), 'transfer_to_allocated');
select results_eq(format($$select c.lifecycle::text, r.status::text, r.decided_at is not null, r.decision_note from public.cases c join public.registration_tracking r on r.case_id = c.id where c.id = %L$$, _t('c3')),
  $$values ('allocated'::text, 'transferred'::text, true, 'confirmed'::text)$$, 'transfer effects');
select is(public._t_queues(_t('c3')), 'my_allocated,vakalatnama_pending,jawabdawa_to_send', 'transfer puts case back in doc queues');
select throws_like(format($$select public.transfer_to_allocated(%L)$$, _t('c3')), 'INVALID_TRANSITION:%', 'transfer twice blocked');

select lives_ok(format($$select public.send_for_registration(%L)$$, _t('c3')), 'send_for_registration again from transferred');
select lives_ok(format($$select public.mark_registration_received(%L)$$, _t('c3')), 'registration received again');
select throws_like(format($$select public.assign_to_other_advocate(%L)$$, _t('c3')), 'VALIDATION:%', 'assign_to_other requires a reason');
select throws_like(format($$select public.assign_to_other_advocate(%L, '   ')$$, _t('c3')), 'VALIDATION:%', 'assign_to_other rejects a blank reason');
select lives_ok(format($$select public.assign_to_other_advocate(%L, 'Regional panel')$$, _t('c3')), 'assign_to_other_advocate');
select results_eq(format($$select c.lifecycle::text, c.previous_lifecycle::text, c.archive_reason::text, r.status::text from public.cases c join public.registration_tracking r on r.case_id = c.id where c.id = %L$$, _t('c3')),
  $$values ('archived'::text, 'registration_pending'::text, 'assigned_to_other_advocate'::text, 'assigned_to_other'::text)$$, 'assign effects');
select is(public._t_queues(_t('c3')), 'archived', 'assigned case in archived queue');
select throws_like(format($$select public.assign_to_other_advocate(%L)$$, _t('c3')), 'INVALID_TRANSITION:%', 'assign twice blocked');

select lives_ok(format($$select public.restore_case(%L)$$, _t('c3')), 'restore assigned case');
select is(public._t_state(_t('c3')), 'registration_pending/pending_receipt/pending_preparation/received_awaiting_decision', 'restore of assigned case -> awaiting decision');

select lives_ok(format($$select public.archive_case(%L, 'other', 'on hold')$$, _t('c3')), 'archive_case from registration_pending');
select lives_ok(format($$select public.restore_case(%L)$$, _t('c3')), 'restore archived registration case');
select is(public._t_state(_t('c3')), 'registration_pending/pending_receipt/pending_preparation/received_awaiting_decision', 'restored to registration_pending');

select is((select array_agg(distinct type::text order by type::text) from public.notifications where case_id = _t('c3')),
  array['case_added', 'case_archived', 'registration_received', 'registration_sent', 'transferred_to_allocated'], 'c3 notifications');
select is((select array_agg(distinct event_type::text order by event_type::text) from public.case_activity where case_id = _t('c3')),
  array['assigned_to_other_advocate', 'case_archived', 'case_created', 'case_restored', 'registration_received', 'registration_sent', 'transferred_to_allocated'],
  'c3 activity events');

-- ================= c4: archive from allocated =================
select throws_like(format($$select public.archive_case(%L, null)$$, _t('c4')), 'VALIDATION:%', 'archive requires reason');
select lives_ok(format($$select public.archive_case(%L, 'no_longer_required', 'dropped')$$, _t('c4')), 'archive_case from allocated');
select is(public._t_queues(_t('c4')), 'archived', 'archived queue');
select throws_like(format($$select public.mark_vakalatnama_received(%L)$$, _t('c4')), 'INVALID_TRANSITION:%', 'vakalatnama blocked when archived');
select lives_ok(format($$select public.restore_case(%L, 'revived')$$, _t('c4')), 'restore archived allocated case');
select results_eq(format($$select lifecycle::text, archive_reason::text, archived_at, status_note from public.cases where id = %L$$, _t('c4')),
  $$values ('allocated'::text, null::text, null::timestamptz, 'revived'::text)$$, 'restored to allocated');

-- ================= c5: ageing restarts at the transfer decision =================
-- created with needs_registration 40 days ago (appointment + sent 40 days ago), transferred today
select set_config('t.c5', public.create_case(jsonb_build_object('company_id', 'aaaaaaaa-c000-4000-8000-0000000000e1',
  'appointment_date', (private.today_ist() - 40)::text, 'case_title', 'Case Five', 'claimant_name', 'Claimant Five'), true, false) ->> 'case_id', true);
reset role;
update public.registration_tracking set sent_at = now() - interval '40 days' where case_id = current_setting('t.c5')::uuid;
set local role authenticated;
select is((select days_pending from public.v_registration_pending where id = _t('c5')), 40, 'registration pending 40 days');
select lives_ok(format($$select public.mark_registration_received(%L)$$, _t('c5')), 'c5 registered case received');
select lives_ok(format($$select public.transfer_to_allocated(%L)$$, _t('c5')), 'c5 transferred today');
select results_eq(format($$select days_pending, is_overdue from public.v_vakalatnama_pending where id = %L$$, _t('c5')),
  $$values (0, false)$$, 'vakalatnama_pending ageing restarts at transfer (0 days, not overdue)');
select results_eq(format($$select days_pending, is_overdue from public.v_jawabdawa_to_send where id = %L$$, _t('c5')),
  $$values (0, false)$$, 'jawabdawa_to_send ageing restarts at transfer (0 days, not overdue)');
select ok(not (public.get_dashboard() -> 'overdue' @> jsonb_build_array(jsonb_build_object('id', _t('c5')))),
  'transferred case not in dashboard overdue list');
select ok(not exists (select 1 from jsonb_array_elements(public.get_report('ageing') -> 'rows') r where r ->> 'case_title' = 'Case Five'),
  'transferred case not in ageing report');
-- a never-registered case still ages from appointment_date
select set_config('t.c6', public.create_case(jsonb_build_object('company_id', 'aaaaaaaa-c000-4000-8000-0000000000e1',
  'appointment_date', (private.today_ist() - 40)::text, 'case_title', 'Case Six', 'claimant_name', 'Claimant Six'), false, false) ->> 'case_id', true);
select results_eq(format($$select days_pending, is_overdue from public.v_vakalatnama_pending where id = %L$$, _t('c6')),
  $$values (40, true)$$, 'non-transferred case ages from appointment_date');

-- ================= IST calendar dates =================
select is(private.today_ist(), (now() at time zone 'Asia/Kolkata')::date, 'today_ist is the Asia/Kolkata date');
-- sent at 01:00 IST three IST days ago (= 19:30 UTC the previous UTC day): exactly 3 days pending
select lives_ok(format($$select public.mark_jawabdawa_sent(%L, %L)$$, _t('c6'),
  ((private.today_ist() - 3)::timestamp + time '01:00') at time zone 'Asia/Kolkata'), 'c6 jawabdawa sent at 01:00 IST');
select is((select days_pending from public.v_jawabdawa_pending where id = _t('c6')), 3, 'jawabdawa_pending counts IST calendar days');

select * from finish();
rollback;
