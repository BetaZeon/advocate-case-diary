-- =============================================================================
-- 1. update_case(p_case_id, p_patch, p_allow_duplicate default false)
--    When the patch changes company_id / appointment_ref_no / claim_number and the result matches
--    another of the owner's cases in the same company (same rule as create_case: case-insensitive,
--    trimmed appointment_ref_no or claim_number), raise 'DUPLICATE: <case_codes>' unless
--    p_allow_duplicate. The 2-argument call keeps working through the default.
-- 2. assign_to_other_advocate requires a reason (BRD §9 Option B).
-- =============================================================================

drop function if exists public.update_case(uuid, jsonb);

create function public.update_case(p_case_id uuid, p_patch jsonb, p_allow_duplicate boolean default false)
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
  v_company uuid;
  v_ref text;
  v_claim text;
  v_check_ref boolean;
  v_check_claim boolean;
  v_codes text;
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

  if not coalesce(p_allow_duplicate, false)
     and v_fields && array['company_id', 'appointment_ref_no', 'claim_number'] then
    select c.company_id, c.appointment_ref_no, c.claim_number into v_company, v_ref, v_claim
      from public.cases c where c.id = p_case_id;

    -- same serialisation as create_case for owner+company
    perform pg_advisory_xact_lock(hashtextextended(s.owner_id::text || ':' || v_company::text, 0));

    -- a moved case is checked on both keys; otherwise only the key that changed
    v_check_ref := v_ref is not null and ('company_id' = any (v_fields) or 'appointment_ref_no' = any (v_fields));
    v_check_claim := v_claim is not null and ('company_id' = any (v_fields) or 'claim_number' = any (v_fields));

    if v_check_ref or v_check_claim then
      select string_agg(c.case_code, ', ' order by c.created_at, c.case_code) into v_codes
        from public.cases c
       where c.owner_id = s.owner_id
         and c.company_id = v_company
         and c.id <> p_case_id
         and ((v_check_ref and lower(btrim(c.appointment_ref_no)) = lower(v_ref))
           or (v_check_claim and lower(btrim(c.claim_number)) = lower(v_claim)));
      if v_codes is not null then
        raise exception using errcode = 'P0001', message = 'DUPLICATE: ' || v_codes;
      end if;
    end if;
  end if;

  perform private.log_activity(s.owner_id, p_case_id, 'case_updated',
    format('Case details updated: %s', array_to_string(v_fields, ', ')),
    jsonb_build_object('fields', to_jsonb(v_fields), 'changes', v_changes,
                       'allowed_duplicate', coalesce(p_allow_duplicate, false)));
end;
$$;

revoke all on function public.update_case(uuid, jsonb, boolean) from public, anon;
grant execute on function public.update_case(uuid, jsonb, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- assign_to_other_advocate: reason is mandatory
-- ---------------------------------------------------------------------------
create or replace function public.assign_to_other_advocate(p_case_id uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  s private.case_state := private.lock_case(p_case_id);
  v_reason text := private.clean(p_reason);
begin
  if not (s.lifecycle = 'registration_pending' and s.registration_status = 'received_awaiting_decision') then
    raise exception using errcode = 'P0001', message = format(
      'INVALID_TRANSITION: case cannot be assigned to another advocate (lifecycle=%s, registration=%s)', s.lifecycle, s.registration_status);
  end if;
  if v_reason is null then
    raise exception using errcode = 'P0001', message = 'VALIDATION: a reason is required when the case is assigned to another advocate';
  end if;

  update public.cases
     set lifecycle = 'archived', previous_lifecycle = 'registration_pending',
         archive_reason = 'assigned_to_other_advocate', archived_at = now(), status_note = v_reason
   where id = p_case_id;
  update public.registration_tracking
     set status = 'assigned_to_other', decided_at = now(), decision_note = v_reason
   where case_id = p_case_id;

  perform private.log_activity(s.owner_id, p_case_id, 'assigned_to_other_advocate',
    concat_ws(' – ', 'Assigned to another advocate; case archived', v_reason),
    jsonb_build_object('at', now(), 'reason', v_reason,
                       'from_lifecycle', 'registration_pending', 'to_lifecycle', 'archived',
                       'from', 'received_awaiting_decision', 'to', 'assigned_to_other'));
  perform private.notify(s.owner_id, p_case_id, 'case_archived',
    format('Case archived (assigned to another advocate): %s', s.case_code), s.case_title);
end;
$$;
