-- =============================================================================
-- Triggers: updated_at maintenance + auth.users -> profiles/app_settings bootstrap
-- =============================================================================

create function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger set_updated_at before update on public.companies
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.cases
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.vakalatnama_tracking
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.jawabdawa_tracking
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.registration_tracking
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.case_documents
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.app_settings
  for each row execute function private.set_updated_at();

-- New auth user => profile row + default reminder settings (15/10/30 days).
create function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, phone, full_name)
  values (
    new.id,
    new.email,
    nullif(btrim(coalesce(new.phone, '')), ''),
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name')
  )
  on conflict (id) do nothing;

  insert into public.app_settings (owner_id, vakalatnama_days, jawabdawa_sent_days, registration_days)
  values (new.id, 15, 10, 30)
  on conflict (owner_id) do nothing;

  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- Keep profile email/phone in sync with auth (phone-login looks up profiles.phone).
create function private.handle_user_contact_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles
     set email = new.email,
         phone = nullif(btrim(coalesce(new.phone, '')), '')
   where id = new.id;
  return new;
end;
$$;

create trigger on_auth_user_contact_changed
  after update of email, phone on auth.users
  for each row
  when (old.email is distinct from new.email or old.phone is distinct from new.phone)
  execute function private.handle_user_contact_change();

revoke all on function private.set_updated_at() from public, anon, authenticated;
revoke all on function private.handle_new_user() from public, anon, authenticated;
revoke all on function private.handle_user_contact_change() from public, anon, authenticated;
