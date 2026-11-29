-- =============================================================================
-- Phone-login brute-force protection (used by the `phone-login` edge function).
--
-- private.login_attempts records every phone-login attempt per key:
--   'phone:+<E.164>'  the normalised phone number (recorded for unknown numbers too, so a lock
--                     never reveals whether a number is registered)
--   'ip:<addr>'       the caller's IP from x-forwarded-for, when present
-- A key is locked when it has >= 5 failures in the last 15 minutes after its most recent success.
-- No client access: the table lives in `private` and the wrapper RPCs are service_role only.
-- =============================================================================

create table private.login_attempts (
  id            bigint generated always as identity primary key,
  key           text not null check (length(key) between 1 and 200),
  attempted_at  timestamptz not null default now(),
  success       boolean not null
);
create index login_attempts_key_time_idx on private.login_attempts (key, attempted_at desc);
create index login_attempts_time_idx on private.login_attempts (attempted_at);

revoke all on table private.login_attempts from public, anon, authenticated, service_role;

-- Lock policy constants (kept in SQL so every caller agrees).
create or replace function private.login_lock_policy(out max_failures integer, out window_interval interval)
language sql immutable
set search_path = ''
as $$ select 5, interval '15 minutes' $$;

-- True when p_key has >= 5 failures within 15 minutes since its last success.
create or replace function public.is_login_locked(p_key text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_max integer;
  v_window interval;
  v_last_ok timestamptz;
  v_failures integer;
begin
  if p_key is null or btrim(p_key) = '' then
    return false;
  end if;
  select max_failures, window_interval into v_max, v_window from private.login_lock_policy();

  select max(a.attempted_at) into v_last_ok
    from private.login_attempts a
   where a.key = p_key and a.success and a.attempted_at > now() - v_window;

  select count(*) into v_failures
    from private.login_attempts a
   where a.key = p_key
     and not a.success
     and a.attempted_at > greatest(now() - v_window, coalesce(v_last_ok, '-infinity'::timestamptz));

  return v_failures >= v_max;
end;
$$;

-- Records one attempt; opportunistically prunes this key's rows older than one day.
create or replace function public.record_login_attempt(p_key text, p_success boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_key is null or btrim(p_key) = '' then
    return;
  end if;
  insert into private.login_attempts (key, success) values (left(p_key, 200), coalesce(p_success, false));
  delete from private.login_attempts where key = left(p_key, 200) and attempted_at < now() - interval '1 day';
end;
$$;

-- Admin/maintenance: unlock a key (e.g. after support verifies the advocate), returns rows removed.
create or replace function public.clear_login_attempts(p_key text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from private.login_attempts where key = p_key;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function private.login_lock_policy() from public, anon, authenticated;
revoke all on function public.is_login_locked(text) from public, anon, authenticated;
revoke all on function public.record_login_attempt(text, boolean) from public, anon, authenticated;
revoke all on function public.clear_login_attempts(text) from public, anon, authenticated;
grant execute on function public.is_login_locked(text) to service_role;
grant execute on function public.record_login_attempt(text, boolean) to service_role;
grant execute on function public.clear_login_attempts(text) to service_role;

-- Daily cleanup of old attempts (02:00 UTC). cron.schedule with a job name upserts.
select cron.schedule(
  'purge-login-attempts',
  '0 2 * * *',
  $$delete from private.login_attempts where attempted_at < now() - interval '7 days';$$
);
