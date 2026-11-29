-- =============================================================================
-- profiles.phone integrity (phone-login looks the advocate up by this column).
--
-- * Clients can no longer UPDATE profiles.phone directly; they call set_profile_phone(p_phone),
--   which normalises to E.164 and enforces uniqueness.
-- * Existing values are normalised to E.164; a partial unique index replaces the plain UNIQUE
--   constraint, and a CHECK keeps future values in E.164 form.
-- * The auth.users -> profiles sync trigger only copies the column that changed, normalises the
--   phone, and never overwrites profiles.phone with null (e.g. when GoTrue clears its own phone).
-- =============================================================================

-- E.164 normaliser. Returns null when the input cannot be normalised.
--   strip spaces / hyphens / dots / parentheses; '00' prefix -> '+'; one leading trunk '0' dropped;
--   10 digits -> +91 (India); 91 + 10 digits -> +91...; must match ^\+[1-9][0-9]{7,14}$.
create or replace function private.normalize_phone(p text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text := regexp_replace(coalesce(p, ''), '[\s\-().]', '', 'g');
begin
  if v = '' then
    return null;
  end if;
  if v ~ '^00[1-9]' then
    v := '+' || substr(v, 3);
  end if;
  if v ~ '^0[1-9][0-9]{9}$' then
    v := substr(v, 2);
  end if;
  if v ~ '^[0-9]{10}$' then
    v := '+91' || v;
  elsif v ~ '^91[0-9]{10}$' then
    v := '+' || v;
  elsif v ~ '^[1-9][0-9]{7,14}$' then
    -- GoTrue stores phones without '+' (e.g. 447700900123)
    v := '+' || v;
  end if;
  if v !~ '^\+[1-9][0-9]{7,14}$' then
    return null;
  end if;
  return v;
end;
$$;

revoke all on function private.normalize_phone(text) from public, anon, authenticated;
grant execute on function private.normalize_phone(text) to service_role;

-- ---------- normalise existing values (skip values that would collide or cannot be normalised) ----------
do $$
declare
  r record;
  v text;
begin
  for r in select id, phone from public.profiles where phone is not null order by created_at, id loop
    v := private.normalize_phone(r.phone);
    if v is null then
      raise warning 'profiles.phone for % (%) is not a valid phone number; set to null', r.id, r.phone;
      update public.profiles set phone = null where id = r.id;
    elsif v is distinct from r.phone then
      if exists (select 1 from public.profiles p where p.phone = v and p.id <> r.id) then
        raise warning 'profiles.phone for % normalises to %, which another profile already uses; set to null', r.id, v;
        update public.profiles set phone = null where id = r.id;
      else
        update public.profiles set phone = v where id = r.id;
      end if;
    end if;
  end loop;
end;
$$;

alter table public.profiles drop constraint if exists profiles_phone_key;
create unique index if not exists profiles_phone_uniq on public.profiles (phone) where phone is not null;
alter table public.profiles
  add constraint profiles_phone_e164 check (phone is null or phone ~ '^\+[1-9][0-9]{7,14}$');

-- ---------- privileges: phone is RPC-only ----------
revoke update on public.profiles from authenticated;
grant update (full_name) on public.profiles to authenticated;

-- set_profile_phone: authenticated caller sets (or clears, with null/blank) their own phone.
-- Returns the stored E.164 value (or null).
create or replace function public.set_profile_phone(p_phone text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_uid();
  v text;
begin
  if private.clean(p_phone) is null then
    v := null;
  else
    v := regexp_replace(p_phone, '[\s\-().]', '', 'g');
    -- user input without a country code must be an Indian number (10 digits, optional 0 / 91 prefix)
    if v !~ '^(\+|00)' and v !~ '^(0?[0-9]{10}|91[0-9]{10})$' then
      v := null;
    else
      v := private.normalize_phone(v);
    end if;
    if v is null then
      raise exception using errcode = 'P0001',
        message = 'VALIDATION: enter a valid mobile number (10 digits, or international format starting with +)';
    end if;
  end if;

  begin
    update public.profiles set phone = v where id = v_uid;
  exception when unique_violation then
    raise exception using errcode = 'P0001', message = 'DUPLICATE: this mobile number is already registered to another account';
  end;
  if not found then
    raise exception using errcode = 'P0001', message = 'NOT_FOUND: profile';
  end if;
  return v;
end;
$$;

revoke all on function public.set_profile_phone(text) from public, anon;
grant execute on function public.set_profile_phone(text) to authenticated, service_role;

-- ---------- auth.users -> profiles triggers ----------
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_phone text := private.normalize_phone(new.phone);
begin
  if v_phone is not null and exists (select 1 from public.profiles p where p.phone = v_phone and p.id <> new.id) then
    v_phone := null; -- never steal another profile's number
  end if;

  insert into public.profiles (id, email, phone, full_name)
  values (
    new.id,
    new.email,
    v_phone,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name')
  )
  on conflict (id) do nothing;

  insert into public.app_settings (owner_id, vakalatnama_days, jawabdawa_sent_days, registration_days)
  values (new.id, 15, 10, 30)
  on conflict (owner_id) do nothing;

  return new;
end;
$$;

create or replace function private.handle_user_contact_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_phone text;
begin
  if new.email is distinct from old.email then
    update public.profiles set email = new.email where id = new.id;
  end if;

  if new.phone is distinct from old.phone then
    v_phone := private.normalize_phone(new.phone);
    -- a cleared or unparseable auth phone never wipes the profile phone
    if v_phone is not null then
      begin
        update public.profiles set phone = v_phone where id = new.id;
      exception when unique_violation then
        raise warning 'auth phone % for user % is already used by another profile; profiles.phone unchanged', v_phone, new.id;
      end;
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.handle_new_user() from public, anon, authenticated;
revoke all on function private.handle_user_contact_change() from public, anon, authenticated;
