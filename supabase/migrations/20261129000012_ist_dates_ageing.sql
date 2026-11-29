-- =============================================================================
-- IST calendar dates + ageing reference after a registration transfer.
--
-- 1. private.today_ist(): "today" in Asia/Kolkata. The DB session time zone is UTC, so current_date
--    and ts::date were a day behind between 00:00 and 05:30 IST.
-- 2. Every ageing calculation converts timestamps with (ts at time zone 'Asia/Kolkata')::date.
-- 3. Vakalatnama Pending / Jawabdawa To Be Sent: when a case came back from registration
--    (registration_status = 'transferred'), ageing restarts at the transfer decision:
--      reference = greatest(appointment_date, (registration_tracking.decided_at at time zone 'Asia/Kolkata')::date)
--    otherwise reference = appointment_date. A case that sat 40 days in Registration Pending is not
--    instantly "40 days overdue" in the document queues the moment it is transferred.
-- get_dashboard (overdue list/count), get_report (queue reports + ageing) and
-- generate_overdue_notifications all read days_pending/is_overdue from these views, so they share the
-- same reference date; get_report's ageing "Pending Since" is now derived as today_ist() - days_pending.
-- Column lists of the views are unchanged (CaseListItem contract).
-- =============================================================================

create or replace function private.today_ist()
returns date
language sql
stable
set search_path = ''
as $$ select (now() at time zone 'Asia/Kolkata')::date $$;

revoke all on function private.today_ist() from public, anon, authenticated;
grant execute on function private.today_ist() to authenticated, service_role;

-- Vakalatnama Pending: ageing from appointment_date (or the transfer decision date, if later)
create or replace view public.v_vakalatnama_pending with (security_invoker = true) as
select l.id, l.case_code, l.case_number, l.case_title, l.claimant_name, l.opposite_party_name,
  l.company_id, l.company_name, l.appointment_ref_no, l.appointment_date, l.claim_number, l.vehicle_reg_no,
  l.lifecycle, l.previous_lifecycle, l.vakalatnama_status, l.jawabdawa_stage, l.registration_status,
  l.jawabdawa_sent_at, l.registration_sent_at, l.close_reason, l.archive_reason, l.created_at, l.last_updated_at,
  (private.today_ist() - ref.d)::integer as days_pending,
  coalesce((private.today_ist() - ref.d) > coalesce(s.vakalatnama_days, 15), false) as is_overdue
from public.v_case_list l
join public.cases c on c.id = l.id
join public.registration_tracking r on r.case_id = l.id
cross join lateral (
  select case when l.registration_status = 'transferred'
              then greatest(l.appointment_date, (r.decided_at at time zone 'Asia/Kolkata')::date)
              else l.appointment_date end as d
) ref
left join public.app_settings s on s.owner_id = c.owner_id
where l.lifecycle = 'allocated' and l.vakalatnama_status = 'pending_receipt';

-- Jawabdawa To Be Sent: same reference date as Vakalatnama Pending
create or replace view public.v_jawabdawa_to_send with (security_invoker = true) as
select l.id, l.case_code, l.case_number, l.case_title, l.claimant_name, l.opposite_party_name,
  l.company_id, l.company_name, l.appointment_ref_no, l.appointment_date, l.claim_number, l.vehicle_reg_no,
  l.lifecycle, l.previous_lifecycle, l.vakalatnama_status, l.jawabdawa_stage, l.registration_status,
  l.jawabdawa_sent_at, l.registration_sent_at, l.close_reason, l.archive_reason, l.created_at, l.last_updated_at,
  (private.today_ist() - ref.d)::integer as days_pending,
  coalesce((private.today_ist() - ref.d) > coalesce(s.jawabdawa_sent_days, 10), false) as is_overdue
from public.v_case_list l
join public.cases c on c.id = l.id
join public.registration_tracking r on r.case_id = l.id
cross join lateral (
  select case when l.registration_status = 'transferred'
              then greatest(l.appointment_date, (r.decided_at at time zone 'Asia/Kolkata')::date)
              else l.appointment_date end as d
) ref
left join public.app_settings s on s.owner_id = c.owner_id
where l.lifecycle = 'allocated' and l.jawabdawa_stage in ('pending_preparation', 'prepared');

-- Jawabdawa Pending (sent, awaiting signed copy): ageing from jawabdawa sent_at (IST date)
create or replace view public.v_jawabdawa_pending with (security_invoker = true) as
select l.id, l.case_code, l.case_number, l.case_title, l.claimant_name, l.opposite_party_name,
  l.company_id, l.company_name, l.appointment_ref_no, l.appointment_date, l.claim_number, l.vehicle_reg_no,
  l.lifecycle, l.previous_lifecycle, l.vakalatnama_status, l.jawabdawa_stage, l.registration_status,
  l.jawabdawa_sent_at, l.registration_sent_at, l.close_reason, l.archive_reason, l.created_at, l.last_updated_at,
  (private.today_ist() - (l.jawabdawa_sent_at at time zone 'Asia/Kolkata')::date)::integer as days_pending,
  coalesce((private.today_ist() - (l.jawabdawa_sent_at at time zone 'Asia/Kolkata')::date) > coalesce(s.jawabdawa_sent_days, 10), false) as is_overdue
from public.v_case_list l
join public.cases c on c.id = l.id
left join public.app_settings s on s.owner_id = c.owner_id
where l.lifecycle = 'allocated' and l.jawabdawa_stage = 'sent_to_company';

-- Registration Pending: ageing from registration sent_at (IST date)
create or replace view public.v_registration_pending with (security_invoker = true) as
select l.id, l.case_code, l.case_number, l.case_title, l.claimant_name, l.opposite_party_name,
  l.company_id, l.company_name, l.appointment_ref_no, l.appointment_date, l.claim_number, l.vehicle_reg_no,
  l.lifecycle, l.previous_lifecycle, l.vakalatnama_status, l.jawabdawa_stage, l.registration_status,
  l.jawabdawa_sent_at, l.registration_sent_at, l.close_reason, l.archive_reason, l.created_at, l.last_updated_at,
  (private.today_ist() - (l.registration_sent_at at time zone 'Asia/Kolkata')::date)::integer as days_pending,
  coalesce((private.today_ist() - (l.registration_sent_at at time zone 'Asia/Kolkata')::date) > coalesce(s.registration_days, 30), false) as is_overdue
from public.v_case_list l
join public.cases c on c.id = l.id
left join public.app_settings s on s.owner_id = c.owner_id
where l.lifecycle = 'registration_pending';

-- ---------------------------------------------------------------------------
-- create_case: case_code year is the IST year
-- ---------------------------------------------------------------------------
create or replace function public.create_case(
  p_case jsonb,
  p_needs_registration boolean default false,
  p_allow_duplicate boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_uid();
  n jsonb := '{}'::jsonb;
  f record;
  v_company uuid;
  v_company_name text;
  v_ref text;
  v_claim text;
  v_dups jsonb;
  v_id uuid;
  v_code text;
  v_reg boolean := coalesce(p_needs_registration, false);
begin
  if p_case is null or jsonb_typeof(p_case) <> 'object' then
    raise exception using errcode = 'P0001', message = 'VALIDATION: p_case must be a JSON object';
  end if;

  for f in select * from private.case_field_spec() loop
    n := n || jsonb_build_object(f.key, private.normalize_case_field(f.key, p_case -> f.key));
  end loop;

  v_company := (n ->> 'company_id')::uuid;
  v_ref := n ->> 'appointment_ref_no';
  v_claim := n ->> 'claim_number';

  v_company_name := private.require_active_company(v_company, v_uid);

  -- Serialize concurrent creates for the same owner+company so the duplicate check is reliable.
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text || ':' || v_company::text, 0));

  if not coalesce(p_allow_duplicate, false) and (v_ref is not null or v_claim is not null) then
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', c.id,
             'case_code', c.case_code,
             'case_title', c.case_title,
             'match', case when v_ref is not null and lower(btrim(c.appointment_ref_no)) = lower(v_ref)
                           then 'appointment_ref_no' else 'claim_number' end
           ) order by c.created_at), '[]'::jsonb)
      into v_dups
      from public.cases c
     where c.owner_id = v_uid
       and c.company_id = v_company
       and ((v_ref is not null and lower(btrim(c.appointment_ref_no)) = lower(v_ref))
         or (v_claim is not null and lower(btrim(c.claim_number)) = lower(v_claim)));
    if jsonb_array_length(v_dups) > 0 then
      return jsonb_build_object('status', 'duplicate', 'duplicates', v_dups);
    end if;
  end if;

  v_code := 'CMS-' || to_char(now() at time zone 'Asia/Kolkata', 'YYYY') || '-' || lpad(nextval('public.case_code_seq')::text, 5, '0');

  insert into public.cases (
    owner_id, case_code, company_id, appointment_ref_no, appointment_date, case_number, case_type, case_title,
    court_name, district, state, claimant_name, opposite_party_name, insurance_company, policy_number,
    claim_number, accident_date, vehicle_reg_no, claim_amount, description, remarks, lifecycle
  ) values (
    v_uid, v_code, v_company, v_ref, (n ->> 'appointment_date')::date, n ->> 'case_number', n ->> 'case_type',
    n ->> 'case_title', n ->> 'court_name', n ->> 'district', n ->> 'state', n ->> 'claimant_name',
    n ->> 'opposite_party_name', n ->> 'insurance_company', n ->> 'policy_number', v_claim,
    (n ->> 'accident_date')::date, n ->> 'vehicle_reg_no', (n ->> 'claim_amount')::numeric(14, 2),
    n ->> 'description', n ->> 'remarks',
    case when v_reg then 'registration_pending' else 'allocated' end::public.case_lifecycle
  )
  returning id into v_id;

  insert into public.vakalatnama_tracking (case_id, owner_id, status) values (v_id, v_uid, 'pending_receipt');
  insert into public.jawabdawa_tracking (case_id, owner_id, stage) values (v_id, v_uid, 'pending_preparation');
  insert into public.registration_tracking (case_id, owner_id, status, sent_at)
  values (v_id, v_uid,
          case when v_reg then 'sent' else 'not_sent' end::public.registration_status,
          case when v_reg then now() end);

  perform private.log_activity(v_uid, v_id, 'case_created',
    format('Case %s created for %s', v_code, v_company_name),
    jsonb_build_object('case_code', v_code, 'company_id', v_company, 'company_name', v_company_name,
                       'needs_registration', v_reg, 'allowed_duplicate', coalesce(p_allow_duplicate, false)));
  perform private.notify(v_uid, v_id, 'case_added', format('New case added: %s', v_code),
    format('%s (%s)', n ->> 'case_title', v_company_name));

  if v_reg then
    perform private.log_activity(v_uid, v_id, 'registration_sent', 'Sent for registration at case creation',
      jsonb_build_object('at', now(), 'from_lifecycle', null, 'to_lifecycle', 'registration_pending'));
    perform private.notify(v_uid, v_id, 'registration_sent', format('Sent for registration: %s', v_code),
      n ->> 'case_title');
  end if;

  return jsonb_build_object('status', 'created', 'case_id', v_id, 'case_code', v_code);
end;
$$;

-- ---------------------------------------------------------------------------
-- search_cases: created_from / created_to compare IST calendar dates
-- ---------------------------------------------------------------------------
create or replace function public.search_cases(
  p_query text default null,
  p_filters jsonb default '{}'::jsonb,
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  id uuid,
  case_code text,
  case_number text,
  case_title text,
  claimant_name text,
  opposite_party_name text,
  company_id uuid,
  company_name text,
  appointment_ref_no text,
  appointment_date date,
  claim_number text,
  vehicle_reg_no text,
  lifecycle public.case_lifecycle,
  previous_lifecycle public.case_lifecycle,
  vakalatnama_status public.vakalatnama_status,
  jawabdawa_stage public.jawabdawa_stage,
  registration_status public.registration_status,
  jawabdawa_sent_at timestamptz,
  registration_sent_at timestamptz,
  close_reason public.close_reason,
  archive_reason public.archive_reason,
  created_at timestamptz,
  last_updated_at timestamptz,
  days_pending integer,
  is_overdue boolean,
  total_count bigint
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_f jsonb := coalesce(p_filters, '{}'::jsonb);
  v_q text := private.clean(p_query);
  v_pat text;
  v_vpat text;
  v_company uuid;
  v_lifecycles text[];
  v_vak text := private.clean(v_f ->> 'vakalatnama_status');
  v_jaw text := private.clean(v_f ->> 'jawabdawa_stage');
  v_reg text := private.clean(v_f ->> 'registration_status');
  v_app_from date;
  v_app_to date;
  v_cr_from date;
  v_cr_to date;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 500);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
begin
  perform private.require_uid();
  if jsonb_typeof(v_f) <> 'object' then
    raise exception using errcode = 'P0001', message = 'VALIDATION: p_filters must be a JSON object';
  end if;

  begin
    v_company := private.clean(v_f ->> 'company_id')::uuid;
    v_app_from := private.clean(v_f ->> 'appointment_from')::date;
    v_app_to := private.clean(v_f ->> 'appointment_to')::date;
    v_cr_from := private.clean(v_f ->> 'created_from')::date;
    v_cr_to := private.clean(v_f ->> 'created_to')::date;
  exception when others then
    raise exception using errcode = 'P0001', message = 'VALIDATION: invalid filter value';
  end;

  if jsonb_typeof(v_f -> 'lifecycle') = 'array' then
    select array_agg(e) into v_lifecycles from jsonb_array_elements_text(v_f -> 'lifecycle') e where e <> '';
  elsif jsonb_typeof(v_f -> 'lifecycle') = 'string' and private.clean(v_f ->> 'lifecycle') is not null then
    v_lifecycles := array[v_f ->> 'lifecycle'];
  end if;

  if v_q is not null then
    v_pat := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
    v_vpat := '%' || replace(replace(replace(upper(regexp_replace(v_q, '[\s-]+', '', 'g')), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;

  return query
  select l.id, l.case_code, l.case_number, l.case_title, l.claimant_name, l.opposite_party_name,
         l.company_id, l.company_name, l.appointment_ref_no, l.appointment_date, l.claim_number, l.vehicle_reg_no,
         l.lifecycle, l.previous_lifecycle, l.vakalatnama_status, l.jawabdawa_stage, l.registration_status,
         l.jawabdawa_sent_at, l.registration_sent_at, l.close_reason, l.archive_reason, l.created_at,
         l.last_updated_at, l.days_pending, l.is_overdue,
         count(*) over () as total_count
    from public.v_case_list l
   where (v_q is null
          or l.case_code ilike v_pat
          or l.case_number ilike v_pat
          or l.case_title ilike v_pat
          or l.claimant_name ilike v_pat
          or l.opposite_party_name ilike v_pat
          or l.company_name ilike v_pat
          or l.claim_number ilike v_pat
          or l.appointment_ref_no ilike v_pat
          or (v_vpat <> '%%' and upper(regexp_replace(coalesce(l.vehicle_reg_no, ''), '[\s-]+', '', 'g')) like v_vpat))
     and (v_company is null or l.company_id = v_company)
     and (v_lifecycles is null or l.lifecycle::text = any (v_lifecycles))
     and (v_vak is null or l.vakalatnama_status::text = v_vak)
     and (v_jaw is null or l.jawabdawa_stage::text = v_jaw)
     and (v_reg is null or l.registration_status::text = v_reg)
     and (v_app_from is null or l.appointment_date >= v_app_from)
     and (v_app_to is null or l.appointment_date <= v_app_to)
     and (v_cr_from is null or (l.created_at at time zone 'Asia/Kolkata')::date >= v_cr_from)
     and (v_cr_to is null or (l.created_at at time zone 'Asia/Kolkata')::date <= v_cr_to)
   order by l.last_updated_at desc, l.id
   limit v_limit offset v_offset;
end;
$$;

-- ---------------------------------------------------------------------------
-- get_report: ageing 'Pending Since' = today_ist() - days_pending (same reference date as the views)
-- ---------------------------------------------------------------------------
create or replace function public.get_report(
  p_report text,
  p_from date default null,
  p_to date default null,
  p_company_id uuid default null
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_title text;
  v_company_name text;
  v_columns jsonb;
  v_rows jsonb;
  v_base_cols jsonb := jsonb_build_array(
    jsonb_build_object('key', 'case_code', 'label', 'Case ID', 'type', 'text'),
    jsonb_build_object('key', 'case_number', 'label', 'Case Number', 'type', 'text'),
    jsonb_build_object('key', 'case_title', 'label', 'Case Title', 'type', 'text'),
    jsonb_build_object('key', 'claimant_name', 'label', 'Claimant', 'type', 'text'),
    jsonb_build_object('key', 'company_name', 'label', 'Company', 'type', 'text'),
    jsonb_build_object('key', 'appointment_date', 'label', 'Appointment Date', 'type', 'date')
  );
  v_age_cols jsonb := jsonb_build_array(
    jsonb_build_object('key', 'days_pending', 'label', 'Days Pending', 'type', 'number'),
    jsonb_build_object('key', 'overdue', 'label', 'Overdue', 'type', 'text')
  );
begin
  perform private.require_uid();

  v_title := case p_report
    when 'total_cases' then 'Total Cases'
    when 'company_wise' then 'Company-wise Cases'
    when 'vakalatnama_pending' then 'Vakalatnama Pending'
    when 'jawabdawa_pending' then 'Jawabdawa Pending'
    when 'jawabdawa_to_send' then 'Jawabdawa To Be Sent'
    when 'registration_pending' then 'Registration Pending'
    when 'archived_cases' then 'Archived / Closed Cases'
    when 'month_wise_allocation' then 'Month-wise Case Allocation'
    when 'ageing' then 'Ageing (Overdue) Report'
  end;
  if v_title is null then
    raise exception using errcode = 'P0001', message = format('VALIDATION: unknown report type %s', coalesce(p_report, 'null'));
  end if;
  if p_from is not null and p_to is not null and p_from > p_to then
    raise exception using errcode = 'P0001', message = 'VALIDATION: from date must be on or before to date';
  end if;
  if p_company_id is not null then
    select co.name into v_company_name from public.companies co where co.id = p_company_id;
    if not found then
      raise exception using errcode = 'P0001', message = format('NOT_FOUND: company %s', p_company_id);
    end if;
  end if;

  if p_report = 'total_cases' then
    v_columns := v_base_cols || jsonb_build_array(
      jsonb_build_object('key', 'appointment_ref_no', 'label', 'Appointment Ref. No.', 'type', 'text'),
      jsonb_build_object('key', 'claim_number', 'label', 'Claim Number', 'type', 'text'),
      jsonb_build_object('key', 'vehicle_reg_no', 'label', 'Vehicle Reg. No.', 'type', 'text'),
      jsonb_build_object('key', 'status', 'label', 'Status', 'type', 'text'),
      jsonb_build_object('key', 'vakalatnama', 'label', 'Vakalatnama', 'type', 'text'),
      jsonb_build_object('key', 'jawabdawa', 'label', 'Jawabdawa', 'type', 'text'),
      jsonb_build_object('key', 'registration', 'label', 'Registration', 'type', 'text'),
      jsonb_build_object('key', 'created_on', 'label', 'Created On', 'type', 'date')
    );
    select coalesce(jsonb_agg(jsonb_build_object(
             'case_code', l.case_code, 'case_number', l.case_number, 'case_title', l.case_title,
             'claimant_name', l.claimant_name, 'company_name', l.company_name, 'appointment_date', l.appointment_date,
             'appointment_ref_no', l.appointment_ref_no, 'claim_number', l.claim_number, 'vehicle_reg_no', l.vehicle_reg_no,
             'status', private.label('lifecycle', l.lifecycle::text),
             'vakalatnama', private.label('vakalatnama', l.vakalatnama_status::text),
             'jawabdawa', private.label('jawabdawa', l.jawabdawa_stage::text),
             'registration', private.label('registration', l.registration_status::text),
             'created_on', (l.created_at at time zone 'Asia/Kolkata')::date
           ) order by l.appointment_date desc, l.case_code), '[]'::jsonb)
      into v_rows
      from public.v_case_list l
     where (p_from is null or l.appointment_date >= p_from)
       and (p_to is null or l.appointment_date <= p_to)
       and (p_company_id is null or l.company_id = p_company_id);

  elsif p_report = 'company_wise' then
    v_columns := jsonb_build_array(
      jsonb_build_object('key', 'company_name', 'label', 'Company', 'type', 'text'),
      jsonb_build_object('key', 'company_status', 'label', 'Company Status', 'type', 'text'),
      jsonb_build_object('key', 'total', 'label', 'Total Cases', 'type', 'number'),
      jsonb_build_object('key', 'allocated', 'label', 'Allocated', 'type', 'number'),
      jsonb_build_object('key', 'registration_pending', 'label', 'Registration Pending', 'type', 'number'),
      jsonb_build_object('key', 'closed', 'label', 'Closed', 'type', 'number'),
      jsonb_build_object('key', 'archived', 'label', 'Archived', 'type', 'number')
    );
    select coalesce(jsonb_agg(to_jsonb(x) order by x.total desc, x.company_name), '[]'::jsonb)
      into v_rows
      from (
        select co.name as company_name,
               case co.status when 'active' then 'Active' else 'Inactive' end as company_status,
               count(c.id) as total,
               count(c.id) filter (where c.lifecycle = 'allocated') as allocated,
               count(c.id) filter (where c.lifecycle = 'registration_pending') as registration_pending,
               count(c.id) filter (where c.lifecycle = 'closed') as closed,
               count(c.id) filter (where c.lifecycle = 'archived') as archived
          from public.companies co
          left join public.cases c
            on c.company_id = co.id
           and (p_from is null or c.appointment_date >= p_from)
           and (p_to is null or c.appointment_date <= p_to)
         where (p_company_id is null or co.id = p_company_id)
         group by co.id, co.name, co.status
      ) x;

  elsif p_report in ('vakalatnama_pending', 'jawabdawa_to_send', 'jawabdawa_pending', 'registration_pending') then
    v_columns := v_base_cols
      || case p_report
           when 'jawabdawa_to_send' then jsonb_build_array(
             jsonb_build_object('key', 'jawabdawa', 'label', 'Jawabdawa Stage', 'type', 'text'))
           when 'jawabdawa_pending' then jsonb_build_array(
             jsonb_build_object('key', 'sent_on', 'label', 'Sent to Company On', 'type', 'date'))
           when 'registration_pending' then jsonb_build_array(
             jsonb_build_object('key', 'registration', 'label', 'Registration Status', 'type', 'text'),
             jsonb_build_object('key', 'sent_on', 'label', 'Sent for Registration On', 'type', 'date'))
           else '[]'::jsonb
         end
      || v_age_cols;
    with q as (
      select * from public.v_vakalatnama_pending where p_report = 'vakalatnama_pending'
      union all select * from public.v_jawabdawa_to_send where p_report = 'jawabdawa_to_send'
      union all select * from public.v_jawabdawa_pending where p_report = 'jawabdawa_pending'
      union all select * from public.v_registration_pending where p_report = 'registration_pending'
    )
    select coalesce(jsonb_agg(jsonb_build_object(
             'case_code', q.case_code, 'case_number', q.case_number, 'case_title', q.case_title,
             'claimant_name', q.claimant_name, 'company_name', q.company_name, 'appointment_date', q.appointment_date,
             'jawabdawa', private.label('jawabdawa', q.jawabdawa_stage::text),
             'registration', private.label('registration', q.registration_status::text),
             'sent_on', (coalesce(case when p_report = 'jawabdawa_pending' then q.jawabdawa_sent_at end,
                                  case when p_report = 'registration_pending' then q.registration_sent_at end)
                         at time zone 'Asia/Kolkata')::date,
             'days_pending', q.days_pending,
             'overdue', case when q.is_overdue then 'Yes' else 'No' end
           ) order by q.days_pending desc nulls last, q.case_code), '[]'::jsonb)
      into v_rows
      from q
     where (p_from is null or q.appointment_date >= p_from)
       and (p_to is null or q.appointment_date <= p_to)
       and (p_company_id is null or q.company_id = p_company_id);
    -- drop keys that are not columns of this report
    select coalesce(jsonb_agg(r.value - (case p_report
             when 'vakalatnama_pending' then array['jawabdawa', 'registration', 'sent_on']
             when 'jawabdawa_to_send' then array['registration', 'sent_on']
             when 'jawabdawa_pending' then array['jawabdawa', 'registration']
             else array['jawabdawa'] end) order by r.ord), '[]'::jsonb)
      into v_rows
      from jsonb_array_elements(v_rows) with ordinality as r(value, ord);

  elsif p_report = 'archived_cases' then
    v_columns := v_base_cols || jsonb_build_array(
      jsonb_build_object('key', 'status', 'label', 'Status', 'type', 'text'),
      jsonb_build_object('key', 'reason', 'label', 'Reason', 'type', 'text'),
      jsonb_build_object('key', 'status_date', 'label', 'Closed / Archived On', 'type', 'date'),
      jsonb_build_object('key', 'note', 'label', 'Note', 'type', 'text')
    );
    select coalesce(jsonb_agg(jsonb_build_object(
             'case_code', c.case_code, 'case_number', c.case_number, 'case_title', c.case_title,
             'claimant_name', c.claimant_name, 'company_name', co.name, 'appointment_date', c.appointment_date,
             'status', private.label('lifecycle', c.lifecycle::text),
             'reason', coalesce(private.label('archive_reason', c.archive_reason::text),
                                private.label('close_reason', c.close_reason::text)),
             'status_date', (coalesce(c.archived_at, c.closed_at) at time zone 'Asia/Kolkata')::date,
             'note', c.status_note
           ) order by coalesce(c.archived_at, c.closed_at) desc nulls last, c.case_code), '[]'::jsonb)
      into v_rows
      from public.cases c
      join public.companies co on co.id = c.company_id
     where c.lifecycle in ('archived', 'closed')
       and (p_from is null or c.appointment_date >= p_from)
       and (p_to is null or c.appointment_date <= p_to)
       and (p_company_id is null or c.company_id = p_company_id);

  elsif p_report = 'month_wise_allocation' then
    v_columns := jsonb_build_array(
      jsonb_build_object('key', 'month', 'label', 'Month', 'type', 'text'),
      jsonb_build_object('key', 'total', 'label', 'Cases Allocated', 'type', 'number'),
      jsonb_build_object('key', 'allocated', 'label', 'Allocated', 'type', 'number'),
      jsonb_build_object('key', 'registration_pending', 'label', 'Registration Pending', 'type', 'number'),
      jsonb_build_object('key', 'closed', 'label', 'Closed', 'type', 'number'),
      jsonb_build_object('key', 'archived', 'label', 'Archived', 'type', 'number')
    );
    select coalesce(jsonb_agg(jsonb_build_object(
             'month', to_char(x.m, 'Mon YYYY'), 'total', x.total, 'allocated', x.allocated,
             'registration_pending', x.registration_pending, 'closed', x.closed, 'archived', x.archived
           ) order by x.m), '[]'::jsonb)
      into v_rows
      from (
        select date_trunc('month', c.appointment_date)::date as m,
               count(*) as total,
               count(*) filter (where c.lifecycle = 'allocated') as allocated,
               count(*) filter (where c.lifecycle = 'registration_pending') as registration_pending,
               count(*) filter (where c.lifecycle = 'closed') as closed,
               count(*) filter (where c.lifecycle = 'archived') as archived
          from public.cases c
         where (p_from is null or c.appointment_date >= p_from)
           and (p_to is null or c.appointment_date <= p_to)
           and (p_company_id is null or c.company_id = p_company_id)
         group by 1
      ) x;

  else -- ageing
    v_columns := jsonb_build_array(
      jsonb_build_object('key', 'queue', 'label', 'Queue', 'type', 'text')
    ) || v_base_cols || jsonb_build_array(
      jsonb_build_object('key', 'pending_since', 'label', 'Pending Since', 'type', 'date'),
      jsonb_build_object('key', 'days_pending', 'label', 'Days Pending', 'type', 'number'),
      jsonb_build_object('key', 'threshold_days', 'label', 'Threshold (Days)', 'type', 'number')
    );
    with st as (
      select coalesce(max(s.vakalatnama_days), 15) as vak,
             coalesce(max(s.jawabdawa_sent_days), 10) as jaw,
             coalesce(max(s.registration_days), 30) as reg
        from public.app_settings s
       where s.owner_id = auth.uid()
    ),
    o as (
      select 'vakalatnama_pending' as queue, q.appointment_date::timestamptz as since, st.vak as threshold, q.*
        from public.v_vakalatnama_pending q, st where q.is_overdue
      union all
      select 'jawabdawa_to_send', q.appointment_date::timestamptz, st.jaw, q.*
        from public.v_jawabdawa_to_send q, st where q.is_overdue
      union all
      select 'jawabdawa_pending', q.jawabdawa_sent_at, st.jaw, q.*
        from public.v_jawabdawa_pending q, st where q.is_overdue
      union all
      select 'registration_pending', q.registration_sent_at, st.reg, q.*
        from public.v_registration_pending q, st where q.is_overdue
    )
    select coalesce(jsonb_agg(jsonb_build_object(
             'queue', private.label('queue', o.queue),
             'case_code', o.case_code, 'case_number', o.case_number, 'case_title', o.case_title,
             'claimant_name', o.claimant_name, 'company_name', o.company_name, 'appointment_date', o.appointment_date,
             'pending_since', private.today_ist() - o.days_pending,
             'days_pending', o.days_pending, 'threshold_days', o.threshold
           ) order by o.days_pending desc, o.case_code), '[]'::jsonb)
      into v_rows
      from o
     where (p_from is null or o.appointment_date >= p_from)
       and (p_to is null or o.appointment_date <= p_to)
       and (p_company_id is null or o.company_id = p_company_id);
  end if;

  return jsonb_build_object(
    'title', v_title,
    'generated_at', now(),
    'filters', jsonb_build_object('from', p_from, 'to', p_to, 'company_id', p_company_id, 'company_name', v_company_name),
    'columns', v_columns,
    'rows', v_rows
  );
end;
$$;

-- Inserts overdue_* notifications for every owner using that owner's thresholds. Idempotent per day.
create or replace function public.generate_overdue_notifications()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  -- Runs as the function owner, so the security_invoker views see every owner's rows;
  -- each view row already uses its owner's app_settings thresholds.
  insert into public.notifications (owner_id, case_id, type, title, body, dedupe_key)
  select c.owner_id, x.id, x.type::public.notification_type,
         format('%s overdue: %s', x.label, x.case_code),
         format('%s – %s pending for %s days', x.case_title, lower(x.label), x.days_pending),
         x.type || ':' || x.id || ':' || private.today_ist()
    from (
      select 'overdue_vakalatnama' as type, 'Vakalatnama' as label, v.id, v.case_code, v.case_title, v.days_pending
        from public.v_vakalatnama_pending v where v.is_overdue
      union all
      select 'overdue_jawabdawa', 'Jawabdawa', v.id, v.case_code, v.case_title, v.days_pending
        from public.v_jawabdawa_to_send v where v.is_overdue
      union all
      select 'overdue_jawabdawa', 'Signed jawabdawa', v.id, v.case_code, v.case_title, v.days_pending
        from public.v_jawabdawa_pending v where v.is_overdue
      union all
      select 'overdue_registration', 'Registration', v.id, v.case_code, v.case_title, v.days_pending
        from public.v_registration_pending v where v.is_overdue
    ) x
    join public.cases c on c.id = x.id
  on conflict (owner_id, dedupe_key) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- dedupe key now uses the IST date (one overdue notification per case per IST day).
