-- =============================================================================
-- Functions / RPCs
--
-- Security model:
--   * Mutating RPCs are SECURITY DEFINER (clients have no direct write privileges on cases,
--     tracking tables, documents, activity or notifications). Every one of them resolves the
--     caller with auth.uid() and explicitly filters on owner_id = auth.uid(); rows of other
--     owners are reported as NOT_FOUND.
--   * Read RPCs (get_dashboard, search_cases, get_report) are SECURITY INVOKER and read the
--     security_invoker views, so RLS applies.
--   * search_path = '' everywhere; all references are schema-qualified.
--   * Errors: SQLSTATE P0001, message '<CODE>: <detail>' with CODE in RPC_ERROR_CODES.
-- Guards mirror packages/shared/src/transitions.ts ACTION_GUARDS exactly.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Private helpers
-- ---------------------------------------------------------------------------

create type private.case_state as (
  id                  uuid,
  owner_id            uuid,
  case_code           text,
  case_title          text,
  lifecycle           public.case_lifecycle,
  previous_lifecycle  public.case_lifecycle,
  vakalatnama_status  public.vakalatnama_status,
  jawabdawa_stage     public.jawabdawa_stage,
  registration_status public.registration_status
);

create function private.require_uid()
returns uuid
language plpgsql stable
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception using errcode = 'P0001', message = 'NOT_FOUND: no authenticated user';
  end if;
  return v_uid;
end;
$$;

create function private.clean(p text)
returns text
language sql immutable
set search_path = ''
as $$ select nullif(btrim(p), '') $$;

-- Locks the case row (FOR UPDATE) and returns its state; NOT_FOUND unless owned by the caller.
create function private.lock_case(p_case_id uuid)
returns private.case_state
language plpgsql
set search_path = ''
as $$
declare
  v_uid uuid := private.require_uid();
  s private.case_state;
begin
  select c.id, c.owner_id, c.case_code, c.case_title, c.lifecycle, c.previous_lifecycle,
         v.status, j.stage, r.status
    into s
    from public.cases c
    join public.vakalatnama_tracking v on v.case_id = c.id
    join public.jawabdawa_tracking j on j.case_id = c.id
    join public.registration_tracking r on r.case_id = c.id
   where c.id = p_case_id
     and c.owner_id = v_uid
     for update of c;
  if not found then
    raise exception using errcode = 'P0001', message = format('NOT_FOUND: case %s', coalesce(p_case_id::text, 'null'));
  end if;
  return s;
end;
$$;

create function private.log_activity(
  p_owner_id uuid, p_case_id uuid, p_event public.activity_event, p_description text, p_metadata jsonb default '{}'::jsonb
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  insert into public.case_activity (owner_id, case_id, event_type, description, metadata)
  values (p_owner_id, p_case_id, p_event, p_description, coalesce(p_metadata, '{}'::jsonb));
end;
$$;

create function private.notify(
  p_owner_id uuid, p_case_id uuid, p_type public.notification_type, p_title text, p_body text default null,
  p_dedupe_key text default null
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  insert into public.notifications (owner_id, case_id, type, title, body, dedupe_key)
  values (p_owner_id, p_case_id, p_type, p_title, p_body, p_dedupe_key)
  on conflict (owner_id, dedupe_key) do nothing;
end;
$$;

create function private.fmt_date(p timestamptz)
returns text
language sql stable
set search_path = ''
as $$ select to_char(p at time zone 'Asia/Kolkata', 'DD Mon YYYY') $$;

create function private.check_at(p_at timestamptz)
returns timestamptz
language plpgsql stable
set search_path = ''
as $$
begin
  if p_at is null then
    return now();
  end if;
  if p_at > now() + interval '1 day' then
    raise exception using errcode = 'P0001', message = 'VALIDATION: date cannot be in the future';
  end if;
  return p_at;
end;
$$;

-- Human readable labels (mirror LABELS / QUEUE_LABELS in packages/shared).
create function private.label(p_kind text, p_value text)
returns text
language sql immutable
set search_path = ''
as $$
  select case p_kind
    when 'lifecycle' then case p_value
      when 'allocated' then 'Allocated'
      when 'registration_pending' then 'Registration Pending'
      when 'closed' then 'Closed'
      when 'archived' then 'Archived' end
    when 'vakalatnama' then case p_value
      when 'pending_receipt' then 'Pending Receipt'
      when 'received' then 'Received' end
    when 'jawabdawa' then case p_value
      when 'pending_preparation' then 'Pending Preparation'
      when 'prepared' then 'Prepared'
      when 'sent_to_company' then 'Sent to Company'
      when 'signed_received' then 'Signed Copy Received' end
    when 'registration' then case p_value
      when 'not_sent' then 'Not Sent'
      when 'sent' then 'Sent for Registration'
      when 'received_awaiting_decision' then 'Received – Decision Pending'
      when 'transferred' then 'Transferred to Allocated Cases'
      when 'assigned_to_other' then 'Assigned to Another Advocate' end
    when 'close_reason' then case p_value
      when 'disposed' then 'Disposed'
      when 'settled' then 'Settled'
      when 'withdrawn' then 'Withdrawn'
      when 'other' then 'Other' end
    when 'archive_reason' then case p_value
      when 'assigned_to_other_advocate' then 'Assigned to another advocate'
      when 'no_longer_required' then 'No longer required'
      when 'other' then 'Other' end
    when 'queue' then case p_value
      when 'my_allocated' then 'My Allocated Cases'
      when 'vakalatnama_pending' then 'Vakalatnama Pending'
      when 'jawabdawa_to_send' then 'Jawabdawa To Be Sent'
      when 'jawabdawa_pending' then 'Jawabdawa Pending'
      when 'registration_pending' then 'Registration Pending'
      when 'archived' then 'Archived / Closed' end
  end
$$;

-- Case input field whitelist: key -> SQL type, max length (text), min length (text).
create function private.case_field_spec()
returns table (key text, sql_type text, max_len integer, min_len integer, required boolean)
language sql immutable
set search_path = ''
as $$
  values
    ('company_id',          'uuid',           null::integer, null::integer, true),
    ('appointment_ref_no',  'text',           100,  null, false),
    ('appointment_date',    'date',           null, null, true),
    ('case_number',         'text',           100,  null, false),
    ('case_type',           'text',           100,  null, false),
    ('case_title',          'text',           300,  3,    true),
    ('court_name',          'text',           200,  null, false),
    ('district',            'text',           100,  null, false),
    ('state',               'text',           100,  null, false),
    ('claimant_name',       'text',           200,  2,    true),
    ('opposite_party_name', 'text',           200,  null, false),
    ('insurance_company',   'text',           200,  null, false),
    ('policy_number',       'text',           100,  null, false),
    ('claim_number',        'text',           100,  null, false),
    ('accident_date',       'date',           null, null, false),
    ('vehicle_reg_no',      'text',           20,   null, false),
    ('claim_amount',        'numeric(14,2)',  null, null, false),
    ('description',         'text',           5000, null, false),
    ('remarks',             'text',           5000, null, false)
$$;

-- Normalizes + validates one case input value; returns its canonical text form (or null).
create function private.normalize_case_field(p_key text, p_raw jsonb)
returns text
language plpgsql
set search_path = ''
as $$
declare
  spec record;
  v text;
begin
  select * into spec from private.case_field_spec() f where f.key = p_key;
  if not found then
    raise exception using errcode = 'P0001', message = format('VALIDATION: unknown field %s', p_key);
  end if;

  if p_raw is null or jsonb_typeof(p_raw) = 'null' then
    v := null;
  elsif jsonb_typeof(p_raw) in ('string', 'number') then
    v := p_raw #>> '{}';
  else
    raise exception using errcode = 'P0001', message = format('VALIDATION: %s has an invalid type', p_key);
  end if;

  v := private.clean(v);
  if v is null then
    if spec.required then
      raise exception using errcode = 'P0001', message = format('VALIDATION: %s is required', p_key);
    end if;
    return null;
  end if;

  if p_key = 'vehicle_reg_no' then
    v := upper(regexp_replace(v, '\s+', '', 'g'));
  end if;

  if spec.sql_type = 'text' then
    if spec.max_len is not null and length(v) > spec.max_len then
      raise exception using errcode = 'P0001', message = format('VALIDATION: %s must be at most %s characters', p_key, spec.max_len);
    end if;
    if spec.min_len is not null and length(v) < spec.min_len then
      raise exception using errcode = 'P0001', message = format('VALIDATION: %s must be at least %s characters', p_key, spec.min_len);
    end if;
    return v;
  end if;

  begin
    if spec.sql_type = 'date' then
      if v !~ '^\d{4}-\d{2}-\d{2}$' then
        raise exception 'bad date';
      end if;
      return (v::date)::text;
    elsif spec.sql_type = 'uuid' then
      return (v::uuid)::text;
    else
      if (v::numeric(14, 2)) < 0 then
        raise exception 'negative';
      end if;
      return (v::numeric(14, 2))::text;
    end if;
  exception when others then
    raise exception using errcode = 'P0001', message = format('VALIDATION: %s has an invalid value', p_key);
  end;
end;
$$;

-- Returns company status for a company owned by the caller, raising NOT_FOUND / COMPANY_INACTIVE.
create function private.require_active_company(p_company_id uuid, p_owner_id uuid)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_status public.company_status;
  v_name text;
begin
  select co.status, co.name into v_status, v_name
    from public.companies co
   where co.id = p_company_id and co.owner_id = p_owner_id
     for share;
  if not found then
    raise exception using errcode = 'P0001', message = format('NOT_FOUND: company %s', p_company_id);
  end if;
  if v_status <> 'active' then
    raise exception using errcode = 'P0001', message = format('COMPANY_INACTIVE: company "%s" is inactive', v_name);
  end if;
  return v_name;
end;
$$;

-- ---------------------------------------------------------------------------
-- create_case
-- ---------------------------------------------------------------------------
create function public.create_case(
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

  v_code := 'CMS-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.case_code_seq')::text, 5, '0');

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
-- update_case: descriptive fields only (lifecycle/status/owner columns are ignored)
-- ---------------------------------------------------------------------------
create function public.update_case(p_case_id uuid, p_patch jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  s private.case_state;
  f record;
  v_new text;
  v_old text;
  v_changes jsonb := '{}'::jsonb;
  v_fields text[] := '{}';
  v_company_name text;
begin
  s := private.lock_case(p_case_id);
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception using errcode = 'P0001', message = 'VALIDATION: p_patch must be a JSON object';
  end if;

  for f in select * from private.case_field_spec() loop
    continue when not (p_patch ? f.key);
    v_new := private.normalize_case_field(f.key, p_patch -> f.key);
    execute format('select (%I)::text from public.cases where id = $1', f.key) into v_old using p_case_id;
    continue when v_old is not distinct from v_new;

    if f.key = 'company_id' then
      v_company_name := private.require_active_company(v_new::uuid, s.owner_id);
    end if;

    execute format('update public.cases set %I = $1::%s where id = $2', f.key, f.sql_type) using v_new, p_case_id;
    v_changes := v_changes || jsonb_build_object(f.key, jsonb_build_object('old', v_old, 'new', v_new));
    v_fields := v_fields || f.key;
  end loop;

  if array_length(v_fields, 1) is null then
    return;
  end if;

  perform private.log_activity(s.owner_id, p_case_id, 'case_updated',
    format('Case details updated: %s', array_to_string(v_fields, ', ')),
    jsonb_build_object('fields', to_jsonb(v_fields), 'changes', v_changes));
end;
$$;

-- ---------------------------------------------------------------------------
-- Transition RPCs
-- ---------------------------------------------------------------------------

create function public.mark_vakalatnama_received(
  p_case_id uuid, p_at timestamptz default null, p_courier_name text default null,
  p_courier_ref text default null, p_remarks text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  s private.case_state := private.lock_case(p_case_id);
  v_at timestamptz := private.check_at(p_at);
begin
  if not (s.lifecycle = 'allocated' and s.vakalatnama_status = 'pending_receipt') then
    raise exception using errcode = 'P0001', message = format(
      'INVALID_TRANSITION: vakalatnama cannot be marked received (lifecycle=%s, vakalatnama=%s)', s.lifecycle, s.vakalatnama_status);
  end if;

  update public.vakalatnama_tracking
     set status = 'received', received_at = v_at,
         courier_name = private.clean(p_courier_name), courier_ref = private.clean(p_courier_ref),
         remarks = coalesce(private.clean(p_remarks), remarks)
   where case_id = p_case_id;

  perform private.log_activity(s.owner_id, p_case_id, 'vakalatnama_received',
    concat_ws(' ', 'Vakalatnama received on ' || private.fmt_date(v_at),
              '(courier: ' || private.clean(p_courier_name) || coalesce(', ref ' || private.clean(p_courier_ref), '') || ')'),
    jsonb_build_object('at', v_at, 'courier_name', private.clean(p_courier_name),
                       'courier_ref', private.clean(p_courier_ref), 'remarks', private.clean(p_remarks),
                       'from', 'pending_receipt', 'to', 'received'));
  perform private.notify(s.owner_id, p_case_id, 'vakalatnama_received',
    format('Vakalatnama received: %s', s.case_code), s.case_title);
end;
$$;

create function public.mark_jawabdawa_prepared(p_case_id uuid, p_at timestamptz default null, p_remarks text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  s private.case_state := private.lock_case(p_case_id);
  v_at timestamptz := private.check_at(p_at);
begin
  if not (s.lifecycle = 'allocated' and s.jawabdawa_stage = 'pending_preparation') then
    raise exception using errcode = 'P0001', message = format(
      'INVALID_TRANSITION: jawabdawa cannot be marked prepared (lifecycle=%s, jawabdawa=%s)', s.lifecycle, s.jawabdawa_stage);
  end if;

  update public.jawabdawa_tracking
     set stage = 'prepared', prepared_at = v_at, remarks = coalesce(private.clean(p_remarks), remarks)
   where case_id = p_case_id;

  perform private.log_activity(s.owner_id, p_case_id, 'jawabdawa_prepared',
    'Jawabdawa prepared on ' || private.fmt_date(v_at),
    jsonb_build_object('at', v_at, 'remarks', private.clean(p_remarks), 'from', s.jawabdawa_stage, 'to', 'prepared'));
end;
$$;

create function public.mark_jawabdawa_sent(
  p_case_id uuid, p_at timestamptz default null, p_courier_name text default null,
  p_courier_ref text default null, p_remarks text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  s private.case_state := private.lock_case(p_case_id);
  v_at timestamptz := private.check_at(p_at);
begin
  if not (s.lifecycle = 'allocated' and s.jawabdawa_stage in ('pending_preparation', 'prepared')) then
    raise exception using errcode = 'P0001', message = format(
      'INVALID_TRANSITION: jawabdawa cannot be marked sent (lifecycle=%s, jawabdawa=%s)', s.lifecycle, s.jawabdawa_stage);
  end if;

  update public.jawabdawa_tracking
     set stage = 'sent_to_company', sent_at = v_at, prepared_at = coalesce(prepared_at, v_at),
         sent_courier_name = private.clean(p_courier_name), sent_courier_ref = private.clean(p_courier_ref),
         remarks = coalesce(private.clean(p_remarks), remarks)
   where case_id = p_case_id;

  perform private.log_activity(s.owner_id, p_case_id, 'jawabdawa_sent',
    concat_ws(' ', 'Jawabdawa sent to company on ' || private.fmt_date(v_at),
              '(courier: ' || private.clean(p_courier_name) || coalesce(', ref ' || private.clean(p_courier_ref), '') || ')'),
    jsonb_build_object('at', v_at, 'courier_name', private.clean(p_courier_name),
                       'courier_ref', private.clean(p_courier_ref), 'remarks', private.clean(p_remarks),
                       'from', s.jawabdawa_stage, 'to', 'sent_to_company'));
  perform private.notify(s.owner_id, p_case_id, 'jawabdawa_sent',
    format('Jawabdawa sent to company: %s', s.case_code), s.case_title);
end;
$$;

create function public.mark_jawabdawa_received(
  p_case_id uuid, p_at timestamptz default null, p_courier_name text default null,
  p_courier_ref text default null, p_remarks text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  s private.case_state := private.lock_case(p_case_id);
  v_at timestamptz := private.check_at(p_at);
begin
  if not (s.lifecycle = 'allocated' and s.jawabdawa_stage = 'sent_to_company') then
    raise exception using errcode = 'P0001', message = format(
      'INVALID_TRANSITION: signed jawabdawa cannot be marked received (lifecycle=%s, jawabdawa=%s)', s.lifecycle, s.jawabdawa_stage);
  end if;

  update public.jawabdawa_tracking
     set stage = 'signed_received', received_at = v_at,
         received_courier_name = private.clean(p_courier_name), received_courier_ref = private.clean(p_courier_ref),
         remarks = coalesce(private.clean(p_remarks), remarks)
   where case_id = p_case_id;

  perform private.log_activity(s.owner_id, p_case_id, 'jawabdawa_received',
    concat_ws(' ', 'Signed jawabdawa received on ' || private.fmt_date(v_at),
              '(courier: ' || private.clean(p_courier_name) || coalesce(', ref ' || private.clean(p_courier_ref), '') || ')'),
    jsonb_build_object('at', v_at, 'courier_name', private.clean(p_courier_name),
                       'courier_ref', private.clean(p_courier_ref), 'remarks', private.clean(p_remarks),
                       'from', 'sent_to_company', 'to', 'signed_received'));
  perform private.notify(s.owner_id, p_case_id, 'jawabdawa_received',
    format('Signed jawabdawa received: %s', s.case_code), s.case_title);
end;
$$;

create function public.send_for_registration(p_case_id uuid, p_at timestamptz default null, p_remarks text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  s private.case_state := private.lock_case(p_case_id);
  v_at timestamptz := private.check_at(p_at);
begin
  if not (s.lifecycle = 'allocated' and s.registration_status in ('not_sent', 'transferred')) then
    raise exception using errcode = 'P0001', message = format(
      'INVALID_TRANSITION: case cannot be sent for registration (lifecycle=%s, registration=%s)', s.lifecycle, s.registration_status);
  end if;

  update public.cases set lifecycle = 'registration_pending' where id = p_case_id;
  update public.registration_tracking
     set status = 'sent', sent_at = v_at, received_at = null, decided_at = null, decision_note = null,
         remarks = coalesce(private.clean(p_remarks), remarks)
   where case_id = p_case_id;

  perform private.log_activity(s.owner_id, p_case_id, 'registration_sent',
    'Sent for registration on ' || private.fmt_date(v_at),
    jsonb_build_object('at', v_at, 'remarks', private.clean(p_remarks),
                       'from_lifecycle', s.lifecycle, 'to_lifecycle', 'registration_pending',
                       'from', s.registration_status, 'to', 'sent'));
  perform private.notify(s.owner_id, p_case_id, 'registration_sent',
    format('Sent for registration: %s', s.case_code), s.case_title);
end;
$$;

create function public.mark_registration_received(p_case_id uuid, p_at timestamptz default null, p_remarks text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  s private.case_state := private.lock_case(p_case_id);
  v_at timestamptz := private.check_at(p_at);
begin
  if not (s.lifecycle = 'registration_pending' and s.registration_status = 'sent') then
    raise exception using errcode = 'P0001', message = format(
      'INVALID_TRANSITION: registered case cannot be marked received (lifecycle=%s, registration=%s)', s.lifecycle, s.registration_status);
  end if;

  update public.registration_tracking
     set status = 'received_awaiting_decision', received_at = v_at,
         remarks = coalesce(private.clean(p_remarks), remarks)
   where case_id = p_case_id;

  perform private.log_activity(s.owner_id, p_case_id, 'registration_received',
    'Registered case received on ' || private.fmt_date(v_at) || ' – decision pending',
    jsonb_build_object('at', v_at, 'remarks', private.clean(p_remarks), 'from', 'sent', 'to', 'received_awaiting_decision'));
  perform private.notify(s.owner_id, p_case_id, 'registration_received',
    format('Registered case received: %s', s.case_code), s.case_title);
end;
$$;

create function public.transfer_to_allocated(p_case_id uuid, p_remarks text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  s private.case_state := private.lock_case(p_case_id);
begin
  if not (s.lifecycle = 'registration_pending' and s.registration_status = 'received_awaiting_decision') then
    raise exception using errcode = 'P0001', message = format(
      'INVALID_TRANSITION: case cannot be transferred to allocated (lifecycle=%s, registration=%s)', s.lifecycle, s.registration_status);
  end if;

  update public.cases set lifecycle = 'allocated' where id = p_case_id;
  update public.registration_tracking
     set status = 'transferred', decided_at = now(), decision_note = private.clean(p_remarks)
   where case_id = p_case_id;

  perform private.log_activity(s.owner_id, p_case_id, 'transferred_to_allocated',
    'Transferred to My Allocated Cases',
    jsonb_build_object('at', now(), 'remarks', private.clean(p_remarks),
                       'from_lifecycle', 'registration_pending', 'to_lifecycle', 'allocated',
                       'from', 'received_awaiting_decision', 'to', 'transferred'));
  perform private.notify(s.owner_id, p_case_id, 'transferred_to_allocated',
    format('Transferred to allocated cases: %s', s.case_code), s.case_title);
end;
$$;

create function public.assign_to_other_advocate(p_case_id uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  s private.case_state := private.lock_case(p_case_id);
begin
  if not (s.lifecycle = 'registration_pending' and s.registration_status = 'received_awaiting_decision') then
    raise exception using errcode = 'P0001', message = format(
      'INVALID_TRANSITION: case cannot be assigned to another advocate (lifecycle=%s, registration=%s)', s.lifecycle, s.registration_status);
  end if;

  update public.cases
     set lifecycle = 'archived', previous_lifecycle = 'registration_pending',
         archive_reason = 'assigned_to_other_advocate', archived_at = now(), status_note = private.clean(p_reason)
   where id = p_case_id;
  update public.registration_tracking
     set status = 'assigned_to_other', decided_at = now(), decision_note = private.clean(p_reason)
   where case_id = p_case_id;

  perform private.log_activity(s.owner_id, p_case_id, 'assigned_to_other_advocate',
    concat_ws(' – ', 'Assigned to another advocate; case archived', private.clean(p_reason)),
    jsonb_build_object('at', now(), 'reason', private.clean(p_reason),
                       'from_lifecycle', 'registration_pending', 'to_lifecycle', 'archived',
                       'from', 'received_awaiting_decision', 'to', 'assigned_to_other'));
  perform private.notify(s.owner_id, p_case_id, 'case_archived',
    format('Case archived (assigned to another advocate): %s', s.case_code), s.case_title);
end;
$$;

create function public.archive_case(p_case_id uuid, p_reason public.archive_reason, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  s private.case_state := private.lock_case(p_case_id);
begin
  if p_reason is null then
    raise exception using errcode = 'P0001', message = 'VALIDATION: archive reason is required';
  end if;
  if not (s.lifecycle in ('allocated', 'registration_pending', 'closed')) then
    raise exception using errcode = 'P0001', message = format('INVALID_TRANSITION: case cannot be archived (lifecycle=%s)', s.lifecycle);
  end if;

  update public.cases
     set previous_lifecycle = s.lifecycle, lifecycle = 'archived', archive_reason = p_reason,
         archived_at = now(), status_note = private.clean(p_note)
   where id = p_case_id;

  perform private.log_activity(s.owner_id, p_case_id, 'case_archived',
    concat_ws(' – ', 'Case archived: ' || private.label('archive_reason', p_reason::text), private.clean(p_note)),
    jsonb_build_object('at', now(), 'reason', p_reason, 'note', private.clean(p_note),
                       'from_lifecycle', s.lifecycle, 'to_lifecycle', 'archived'));
  perform private.notify(s.owner_id, p_case_id, 'case_archived',
    format('Case archived: %s', s.case_code), s.case_title);
end;
$$;

create function public.close_case(p_case_id uuid, p_reason public.close_reason, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  s private.case_state := private.lock_case(p_case_id);
begin
  if p_reason is null then
    raise exception using errcode = 'P0001', message = 'VALIDATION: close reason is required';
  end if;
  if not (s.lifecycle = 'allocated') then
    raise exception using errcode = 'P0001', message = format('INVALID_TRANSITION: case cannot be closed (lifecycle=%s)', s.lifecycle);
  end if;

  update public.cases
     set previous_lifecycle = s.lifecycle, lifecycle = 'closed', close_reason = p_reason,
         closed_at = now(), status_note = private.clean(p_note)
   where id = p_case_id;

  perform private.log_activity(s.owner_id, p_case_id, 'case_closed',
    concat_ws(' – ', 'Case closed: ' || private.label('close_reason', p_reason::text), private.clean(p_note)),
    jsonb_build_object('at', now(), 'reason', p_reason, 'note', private.clean(p_note),
                       'from_lifecycle', s.lifecycle, 'to_lifecycle', 'closed'));
end;
$$;

create function public.restore_case(p_case_id uuid, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  s private.case_state := private.lock_case(p_case_id);
  v_target public.case_lifecycle;
begin
  if not (s.lifecycle in ('archived', 'closed')) then
    raise exception using errcode = 'P0001', message = format('INVALID_TRANSITION: case cannot be restored (lifecycle=%s)', s.lifecycle);
  end if;

  if s.registration_status = 'assigned_to_other' then
    v_target := 'registration_pending';
    update public.registration_tracking
       set status = 'received_awaiting_decision', decided_at = null, decision_note = null
     where case_id = p_case_id;
  else
    v_target := coalesce(s.previous_lifecycle, 'allocated');
  end if;

  -- Archive fields are always cleared. Close fields are cleared unless the case returns to 'closed'
  -- (i.e. a closed case that was archived is restored back to closed).
  update public.cases c
     set lifecycle = v_target,
         previous_lifecycle = null,
         archive_reason = null,
         archived_at = null,
         close_reason = case when v_target = 'closed' then c.close_reason end,
         closed_at = case when v_target = 'closed' then c.closed_at end,
         status_note = private.clean(p_note)
   where c.id = p_case_id;

  perform private.log_activity(s.owner_id, p_case_id, 'case_restored',
    concat_ws(' – ', 'Case restored to ' || private.label('lifecycle', v_target::text), private.clean(p_note)),
    jsonb_build_object('at', now(), 'note', private.clean(p_note),
                       'from_lifecycle', s.lifecycle, 'to_lifecycle', v_target));
end;
$$;

-- ---------------------------------------------------------------------------
-- Documents
-- ---------------------------------------------------------------------------
create function public.register_document(
  p_case_id uuid, p_category_id uuid, p_file_name text, p_storage_path text, p_mime_type text, p_size_bytes bigint
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  s private.case_state := private.lock_case(p_case_id);
  v_cat_code text;
  v_cat_name text;
  v_file text := private.clean(p_file_name);
  v_path text := private.clean(p_storage_path);
  v_id uuid;
begin
  select dc.code, dc.name into v_cat_code, v_cat_name
    from public.document_categories dc
   where dc.id = p_category_id and (dc.owner_id is null or dc.owner_id = s.owner_id);
  if not found then
    raise exception using errcode = 'P0001', message = format('NOT_FOUND: document category %s', coalesce(p_category_id::text, 'null'));
  end if;

  if v_file is null or length(v_file) > 255 then
    raise exception using errcode = 'P0001', message = 'VALIDATION: file_name is required (max 255 characters)';
  end if;
  if v_path is null
     or left(v_path, length(s.owner_id::text || '/' || p_case_id::text || '/')) <> s.owner_id::text || '/' || p_case_id::text || '/'
     or length(v_path) <= length(s.owner_id::text || '/' || p_case_id::text || '/')
     or v_path like '%..%' then
    raise exception using errcode = 'P0001', message = 'VALIDATION: storage_path must start with <owner_id>/<case_id>/';
  end if;
  if p_mime_type is null or p_mime_type not in (
    'application/pdf', 'image/jpeg', 'image/png', 'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ) then
    raise exception using errcode = 'P0001', message = format('VALIDATION: file type %s is not allowed', coalesce(p_mime_type, 'null'));
  end if;
  if p_size_bytes is null or p_size_bytes <= 0 or p_size_bytes > 25 * 1024 * 1024 then
    raise exception using errcode = 'P0001', message = 'VALIDATION: file size must be between 1 byte and 25 MB';
  end if;

  begin
    insert into public.case_documents (owner_id, case_id, category_id, file_name, storage_path, mime_type, size_bytes)
    values (s.owner_id, p_case_id, p_category_id, v_file, v_path, p_mime_type, p_size_bytes)
    returning id into v_id;
  exception when unique_violation then
    raise exception using errcode = 'P0001', message = 'VALIDATION: storage_path is already registered';
  end;

  perform private.log_activity(s.owner_id, p_case_id, 'document_uploaded',
    format('Document uploaded: %s (%s)', v_file, v_cat_name),
    jsonb_build_object('document_id', v_id, 'file_name', v_file, 'category_id', p_category_id,
                       'category_name', v_cat_name, 'mime_type', p_mime_type, 'size_bytes', p_size_bytes));

  if v_cat_code = 'jawabdawa_draft' and s.lifecycle = 'allocated' and s.jawabdawa_stage = 'pending_preparation' then
    update public.jawabdawa_tracking set stage = 'prepared', prepared_at = now() where case_id = p_case_id;
    perform private.log_activity(s.owner_id, p_case_id, 'jawabdawa_prepared',
      format('Jawabdawa marked prepared (draft uploaded: %s)', v_file),
      jsonb_build_object('at', now(), 'auto', true, 'document_id', v_id,
                         'from', 'pending_preparation', 'to', 'prepared'));
  end if;

  return v_id;
end;
$$;

create function public.update_document(p_document_id uuid, p_file_name text default null, p_category_id uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_uid();
  d record;
  v_file text := private.clean(p_file_name);
  v_cat_name text;
  v_changes jsonb := '{}'::jsonb;
begin
  select cd.* into d from public.case_documents cd
   where cd.id = p_document_id and cd.owner_id = v_uid
     for update;
  if not found then
    raise exception using errcode = 'P0001', message = format('NOT_FOUND: document %s', coalesce(p_document_id::text, 'null'));
  end if;
  if d.deleted_at is not null then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION: document is in trash; restore it first';
  end if;

  if v_file is not null and v_file is distinct from d.file_name then
    if length(v_file) > 255 then
      raise exception using errcode = 'P0001', message = 'VALIDATION: file_name must be at most 255 characters';
    end if;
    v_changes := v_changes || jsonb_build_object('file_name', jsonb_build_object('old', d.file_name, 'new', v_file));
  end if;

  if p_category_id is not null and p_category_id is distinct from d.category_id then
    select dc.name into v_cat_name from public.document_categories dc
     where dc.id = p_category_id and (dc.owner_id is null or dc.owner_id = v_uid);
    if not found then
      raise exception using errcode = 'P0001', message = format('NOT_FOUND: document category %s', p_category_id);
    end if;
    v_changes := v_changes || jsonb_build_object('category_id', jsonb_build_object('old', d.category_id, 'new', p_category_id));
  end if;

  if v_changes = '{}'::jsonb then
    return;
  end if;

  update public.case_documents
     set file_name = coalesce(v_file, file_name),
         category_id = coalesce(p_category_id, category_id)
   where id = p_document_id;

  perform private.log_activity(v_uid, d.case_id, 'document_updated',
    format('Document updated: %s', coalesce(v_file, d.file_name)),
    jsonb_build_object('document_id', p_document_id, 'changes', v_changes));
end;
$$;

create function public.soft_delete_document(p_document_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_uid();
  d record;
begin
  select cd.id, cd.case_id, cd.file_name, cd.deleted_at into d from public.case_documents cd
   where cd.id = p_document_id and cd.owner_id = v_uid
     for update;
  if not found then
    raise exception using errcode = 'P0001', message = format('NOT_FOUND: document %s', coalesce(p_document_id::text, 'null'));
  end if;
  if d.deleted_at is not null then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION: document is already in trash';
  end if;

  update public.case_documents set deleted_at = now() where id = p_document_id;

  perform private.log_activity(v_uid, d.case_id, 'document_deleted',
    format('Document moved to trash: %s', d.file_name),
    jsonb_build_object('document_id', p_document_id, 'file_name', d.file_name));
end;
$$;

create function public.restore_document(p_document_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_uid();
  d record;
begin
  select cd.id, cd.case_id, cd.file_name, cd.deleted_at into d from public.case_documents cd
   where cd.id = p_document_id and cd.owner_id = v_uid
     for update;
  if not found then
    raise exception using errcode = 'P0001', message = format('NOT_FOUND: document %s', coalesce(p_document_id::text, 'null'));
  end if;
  if d.deleted_at is null then
    raise exception using errcode = 'P0001', message = 'INVALID_TRANSITION: document is not in trash';
  end if;

  update public.case_documents set deleted_at = null where id = p_document_id;

  perform private.log_activity(v_uid, d.case_id, 'document_restored',
    format('Document restored from trash: %s', d.file_name),
    jsonb_build_object('document_id', p_document_id, 'file_name', d.file_name));
end;
$$;

-- ---------------------------------------------------------------------------
-- Notifications
-- ---------------------------------------------------------------------------
create function public.mark_notification_read(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_uid();
begin
  update public.notifications
     set read_at = coalesce(read_at, now())
   where id = p_id and owner_id = v_uid;
  if not found then
    raise exception using errcode = 'P0001', message = format('NOT_FOUND: notification %s', coalesce(p_id::text, 'null'));
  end if;
end;
$$;

create function public.mark_all_notifications_read()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_uid();
  v_count integer;
begin
  update public.notifications set read_at = now() where owner_id = v_uid and read_at is null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- Read RPCs (SECURITY INVOKER: RLS applies)
-- ---------------------------------------------------------------------------

create function public.get_dashboard()
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_counts jsonb;
  v_overdue_count integer;
  v_unread integer;
  v_overdue jsonb;
  v_recent_added jsonb;
  v_recent_updated jsonb;
  v_recent_docs jsonb;
  v_companies jsonb;
begin
  perform private.require_uid();

  select jsonb_build_object(
           'total', count(*),
           'active', count(*) filter (where l.lifecycle in ('allocated', 'registration_pending')),
           'my_allocated', count(*) filter (where l.lifecycle = 'allocated'),
           'vakalatnama_pending', count(*) filter (where l.lifecycle = 'allocated' and l.vakalatnama_status = 'pending_receipt'),
           'jawabdawa_pending', count(*) filter (where l.lifecycle = 'allocated' and l.jawabdawa_stage = 'sent_to_company'),
           'jawabdawa_to_send', count(*) filter (where l.lifecycle = 'allocated' and l.jawabdawa_stage in ('pending_preparation', 'prepared')),
           'registration_pending', count(*) filter (where l.lifecycle = 'registration_pending'),
           'registration_awaiting_decision', count(*) filter (where l.lifecycle = 'registration_pending' and l.registration_status = 'received_awaiting_decision'),
           'archived', count(*) filter (where l.lifecycle in ('archived', 'closed'))
         )
    into v_counts
    from public.v_case_list l;

  with o as (
    select 'vakalatnama_pending' as queue, q.* from public.v_vakalatnama_pending q where q.is_overdue
    union all
    select 'jawabdawa_to_send', q.* from public.v_jawabdawa_to_send q where q.is_overdue
    union all
    select 'jawabdawa_pending', q.* from public.v_jawabdawa_pending q where q.is_overdue
    union all
    select 'registration_pending', q.* from public.v_registration_pending q where q.is_overdue
  ),
  ranked as (
    select o.*, count(*) over () as total_overdue from o order by o.days_pending desc, o.case_code limit 20
  )
  select coalesce(max(r.total_overdue), 0),
         coalesce(jsonb_agg((to_jsonb(r) - 'total_overdue') order by r.days_pending desc, r.case_code), '[]'::jsonb)
    into v_overdue_count, v_overdue
    from ranked r;

  select count(*) into v_unread from public.notifications n where n.read_at is null;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc), '[]'::jsonb) into v_recent_added
    from (select * from public.v_case_list l order by l.created_at desc limit 5) x;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.last_updated_at desc), '[]'::jsonb) into v_recent_updated
    from (select * from public.v_case_list l order by l.last_updated_at desc limit 5) x;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.uploaded_at desc), '[]'::jsonb) into v_recent_docs
    from (
      select d.id, d.case_id, c.case_code, d.file_name, dc.name as category_name, d.uploaded_at
        from public.case_documents d
        join public.cases c on c.id = d.case_id
        join public.document_categories dc on dc.id = d.category_id
       where d.deleted_at is null
       order by d.uploaded_at desc
       limit 5
    ) x;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.total desc, x.company_name), '[]'::jsonb) into v_companies
    from (
      select co.id as company_id, co.name as company_name,
             count(c.id) filter (where c.lifecycle in ('allocated', 'registration_pending'))::integer as active,
             count(c.id)::integer as total
        from public.companies co
        left join public.cases c on c.company_id = co.id
       group by co.id, co.name
    ) x;

  return jsonb_build_object(
    'counts', v_counts || jsonb_build_object('overdue', v_overdue_count, 'unread_notifications', v_unread),
    'recent_added', v_recent_added,
    'recent_updated', v_recent_updated,
    'recent_documents', v_recent_docs,
    'overdue', v_overdue,
    'company_distribution', v_companies
  );
end;
$$;

create function public.search_cases(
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
     and (v_cr_from is null or l.created_at::date >= v_cr_from)
     and (v_cr_to is null or l.created_at::date <= v_cr_to)
   order by l.last_updated_at desc, l.id
   limit v_limit offset v_offset;
end;
$$;

create function public.get_report(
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
             'pending_since', (o.since at time zone 'Asia/Kolkata')::date,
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

-- ---------------------------------------------------------------------------
-- Background jobs (not callable by clients)
-- ---------------------------------------------------------------------------

-- Inserts overdue_* notifications for every owner using that owner's thresholds. Idempotent per day.
create function public.generate_overdue_notifications()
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
         x.type || ':' || x.id || ':' || current_date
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

-- Deletes trashed documents older than 30 days and returns their storage paths
-- (the purge-trash edge function then removes the objects from storage).
create function public.purge_expired_documents()
returns setof text
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  delete from public.case_documents
   where deleted_at is not null
     and deleted_at < now() - interval '30 days'
  returning storage_path;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------
revoke all on all functions in schema private from public, anon, authenticated;
grant execute on function private.label(text, text) to authenticated, service_role;
grant execute on function private.require_uid() to authenticated, service_role;
grant execute on function private.clean(text) to authenticated, service_role;

revoke all on function public.create_case(jsonb, boolean, boolean) from public, anon;
revoke all on function public.update_case(uuid, jsonb) from public, anon;
revoke all on function public.mark_vakalatnama_received(uuid, timestamptz, text, text, text) from public, anon;
revoke all on function public.mark_jawabdawa_prepared(uuid, timestamptz, text) from public, anon;
revoke all on function public.mark_jawabdawa_sent(uuid, timestamptz, text, text, text) from public, anon;
revoke all on function public.mark_jawabdawa_received(uuid, timestamptz, text, text, text) from public, anon;
revoke all on function public.send_for_registration(uuid, timestamptz, text) from public, anon;
revoke all on function public.mark_registration_received(uuid, timestamptz, text) from public, anon;
revoke all on function public.transfer_to_allocated(uuid, text) from public, anon;
revoke all on function public.assign_to_other_advocate(uuid, text) from public, anon;
revoke all on function public.archive_case(uuid, public.archive_reason, text) from public, anon;
revoke all on function public.close_case(uuid, public.close_reason, text) from public, anon;
revoke all on function public.restore_case(uuid, text) from public, anon;
revoke all on function public.register_document(uuid, uuid, text, text, text, bigint) from public, anon;
revoke all on function public.update_document(uuid, text, uuid) from public, anon;
revoke all on function public.soft_delete_document(uuid) from public, anon;
revoke all on function public.restore_document(uuid) from public, anon;
revoke all on function public.mark_notification_read(uuid) from public, anon;
revoke all on function public.mark_all_notifications_read() from public, anon;
revoke all on function public.get_dashboard() from public, anon;
revoke all on function public.search_cases(text, jsonb, integer, integer) from public, anon;
revoke all on function public.get_report(text, date, date, uuid) from public, anon;

grant execute on function public.create_case(jsonb, boolean, boolean) to authenticated, service_role;
grant execute on function public.update_case(uuid, jsonb) to authenticated, service_role;
grant execute on function public.mark_vakalatnama_received(uuid, timestamptz, text, text, text) to authenticated, service_role;
grant execute on function public.mark_jawabdawa_prepared(uuid, timestamptz, text) to authenticated, service_role;
grant execute on function public.mark_jawabdawa_sent(uuid, timestamptz, text, text, text) to authenticated, service_role;
grant execute on function public.mark_jawabdawa_received(uuid, timestamptz, text, text, text) to authenticated, service_role;
grant execute on function public.send_for_registration(uuid, timestamptz, text) to authenticated, service_role;
grant execute on function public.mark_registration_received(uuid, timestamptz, text) to authenticated, service_role;
grant execute on function public.transfer_to_allocated(uuid, text) to authenticated, service_role;
grant execute on function public.assign_to_other_advocate(uuid, text) to authenticated, service_role;
grant execute on function public.archive_case(uuid, public.archive_reason, text) to authenticated, service_role;
grant execute on function public.close_case(uuid, public.close_reason, text) to authenticated, service_role;
grant execute on function public.restore_case(uuid, text) to authenticated, service_role;
grant execute on function public.register_document(uuid, uuid, text, text, text, bigint) to authenticated, service_role;
grant execute on function public.update_document(uuid, text, uuid) to authenticated, service_role;
grant execute on function public.soft_delete_document(uuid) to authenticated, service_role;
grant execute on function public.restore_document(uuid) to authenticated, service_role;
grant execute on function public.mark_notification_read(uuid) to authenticated, service_role;
grant execute on function public.mark_all_notifications_read() to authenticated, service_role;
grant execute on function public.get_dashboard() to authenticated, service_role;
grant execute on function public.search_cases(text, jsonb, integer, integer) to authenticated, service_role;
grant execute on function public.get_report(text, date, date, uuid) to authenticated, service_role;

revoke all on function public.generate_overdue_notifications() from public, anon, authenticated;
grant execute on function public.generate_overdue_notifications() to service_role;
revoke all on function public.purge_expired_documents() from public, anon, authenticated;
grant execute on function public.purge_expired_documents() to service_role;
