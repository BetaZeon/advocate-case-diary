-- =============================================================================
-- Views. All security_invoker => RLS of the querying user applies.
-- Every view exposes exactly the CaseListItem columns (contract.ts).
-- days_pending = current_date - reference_date::date (per queue); is_overdue = days_pending > threshold
-- from the case owner's app_settings (defaults 15/10/30 when missing).
-- =============================================================================

create view public.v_case_list with (security_invoker = true) as
select
  c.id,
  c.case_code,
  c.case_number,
  c.case_title,
  c.claimant_name,
  c.opposite_party_name,
  c.company_id,
  co.name as company_name,
  c.appointment_ref_no,
  c.appointment_date,
  c.claim_number,
  c.vehicle_reg_no,
  c.lifecycle,
  c.previous_lifecycle,
  v.status as vakalatnama_status,
  j.stage as jawabdawa_stage,
  r.status as registration_status,
  j.sent_at as jawabdawa_sent_at,
  r.sent_at as registration_sent_at,
  c.close_reason,
  c.archive_reason,
  c.created_at,
  greatest(c.updated_at, v.updated_at, j.updated_at, r.updated_at) as last_updated_at,
  null::integer as days_pending,
  false as is_overdue
from public.cases c
join public.companies co on co.id = c.company_id
join public.vakalatnama_tracking v on v.case_id = c.id
join public.jawabdawa_tracking j on j.case_id = c.id
join public.registration_tracking r on r.case_id = c.id;

-- My Allocated Cases (no ageing)
create view public.v_my_allocated with (security_invoker = true) as
select l.* from public.v_case_list l where l.lifecycle = 'allocated';

-- Vakalatnama Pending: ageing from appointment_date
create view public.v_vakalatnama_pending with (security_invoker = true) as
select l.id, l.case_code, l.case_number, l.case_title, l.claimant_name, l.opposite_party_name,
  l.company_id, l.company_name, l.appointment_ref_no, l.appointment_date, l.claim_number, l.vehicle_reg_no,
  l.lifecycle, l.previous_lifecycle, l.vakalatnama_status, l.jawabdawa_stage, l.registration_status,
  l.jawabdawa_sent_at, l.registration_sent_at, l.close_reason, l.archive_reason, l.created_at, l.last_updated_at,
  (current_date - (l.appointment_date)::date)::integer as days_pending,
  coalesce((current_date - (l.appointment_date)::date) > coalesce(s.vakalatnama_days, 15), false) as is_overdue
from public.v_case_list l
join public.cases c on c.id = l.id
left join public.app_settings s on s.owner_id = c.owner_id
where l.lifecycle = 'allocated' and l.vakalatnama_status = 'pending_receipt';

-- Jawabdawa To Be Sent: ageing from appointment_date
create view public.v_jawabdawa_to_send with (security_invoker = true) as
select l.id, l.case_code, l.case_number, l.case_title, l.claimant_name, l.opposite_party_name,
  l.company_id, l.company_name, l.appointment_ref_no, l.appointment_date, l.claim_number, l.vehicle_reg_no,
  l.lifecycle, l.previous_lifecycle, l.vakalatnama_status, l.jawabdawa_stage, l.registration_status,
  l.jawabdawa_sent_at, l.registration_sent_at, l.close_reason, l.archive_reason, l.created_at, l.last_updated_at,
  (current_date - (l.appointment_date)::date)::integer as days_pending,
  coalesce((current_date - (l.appointment_date)::date) > coalesce(s.jawabdawa_sent_days, 10), false) as is_overdue
from public.v_case_list l
join public.cases c on c.id = l.id
left join public.app_settings s on s.owner_id = c.owner_id
where l.lifecycle = 'allocated' and l.jawabdawa_stage in ('pending_preparation', 'prepared');

-- Jawabdawa Pending (sent, awaiting signed copy): ageing from jawabdawa sent_at
create view public.v_jawabdawa_pending with (security_invoker = true) as
select l.id, l.case_code, l.case_number, l.case_title, l.claimant_name, l.opposite_party_name,
  l.company_id, l.company_name, l.appointment_ref_no, l.appointment_date, l.claim_number, l.vehicle_reg_no,
  l.lifecycle, l.previous_lifecycle, l.vakalatnama_status, l.jawabdawa_stage, l.registration_status,
  l.jawabdawa_sent_at, l.registration_sent_at, l.close_reason, l.archive_reason, l.created_at, l.last_updated_at,
  (current_date - (l.jawabdawa_sent_at)::date)::integer as days_pending,
  coalesce((current_date - (l.jawabdawa_sent_at)::date) > coalesce(s.jawabdawa_sent_days, 10), false) as is_overdue
from public.v_case_list l
join public.cases c on c.id = l.id
left join public.app_settings s on s.owner_id = c.owner_id
where l.lifecycle = 'allocated' and l.jawabdawa_stage = 'sent_to_company';

-- Registration Pending: ageing from registration sent_at
create view public.v_registration_pending with (security_invoker = true) as
select l.id, l.case_code, l.case_number, l.case_title, l.claimant_name, l.opposite_party_name,
  l.company_id, l.company_name, l.appointment_ref_no, l.appointment_date, l.claim_number, l.vehicle_reg_no,
  l.lifecycle, l.previous_lifecycle, l.vakalatnama_status, l.jawabdawa_stage, l.registration_status,
  l.jawabdawa_sent_at, l.registration_sent_at, l.close_reason, l.archive_reason, l.created_at, l.last_updated_at,
  (current_date - (l.registration_sent_at)::date)::integer as days_pending,
  coalesce((current_date - (l.registration_sent_at)::date) > coalesce(s.registration_days, 30), false) as is_overdue
from public.v_case_list l
join public.cases c on c.id = l.id
left join public.app_settings s on s.owner_id = c.owner_id
where l.lifecycle = 'registration_pending';

-- Archived / Closed (no ageing)
create view public.v_archived with (security_invoker = true) as
select l.* from public.v_case_list l where l.lifecycle in ('archived', 'closed');

-- Views are read-only API surfaces for authenticated users only.
revoke all on public.v_case_list, public.v_my_allocated, public.v_vakalatnama_pending, public.v_jawabdawa_to_send,
  public.v_jawabdawa_pending, public.v_registration_pending, public.v_archived from anon, authenticated;
grant select on public.v_case_list, public.v_my_allocated, public.v_vakalatnama_pending, public.v_jawabdawa_to_send,
  public.v_jawabdawa_pending, public.v_registration_pending, public.v_archived to authenticated, service_role;
