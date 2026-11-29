-- =============================================================================
-- Phone-login throttling, redesigned so one attacker cannot lock the real advocate out.
--
-- Keys recorded by the phone-login edge function for every attempt:
--   'pip:+<E.164>|<ip>'  phone + caller IP  → locked after  5 failures in 15 minutes   (primary lock)
--   'ip:<ip>'            caller IP, all phones → locked after 20 failures in 15 minutes
--   'phone:+<E.164>'     phone, all IPs      → locked after 50 failures in 1 hour (distributed attacks only)
-- Failures count only after the key's most recent success inside the window.
-- In addition the function waits login_backoff_ms('phone:…') before checking the password:
-- 100 ms · 2^(failures-1) for the phone's failures in the last 15 minutes, capped at 5 000 ms,
-- which slows a distributed guesser without a cheap hard lock of the real user's number.
-- A wrong guess from IP A therefore locks only (P, A); the advocate can still sign in from IP B.
-- All functions stay service_role only; clear_login_attempts(key) remains the admin unlock.
-- =============================================================================

-- (max failures, window) per key type
create or replace function private.login_key_policy(p_key text, out max_failures integer, out window_interval interval)
language sql
immutable
set search_path = ''
as $$
  select case
           when p_key like 'pip:%' then 5
           when p_key like 'ip:%' then 20
           when p_key like 'phone:%' then 50
           else 5
         end,
         case when p_key like 'phone:%' then interval '1 hour' else interval '15 minutes' end
$$;

-- Failures for p_key within p_window, counted after the key's last success in that window.
create or replace function private.login_failures(p_key text, p_window interval)
returns integer
language sql
stable
set search_path = ''
as $$
  select count(*)::integer
    from private.login_attempts a
   where a.key = p_key
     and not a.success
     and a.attempted_at > greatest(
           now() - p_window,
           coalesce((select max(s.attempted_at) from private.login_attempts s
                      where s.key = p_key and s.success and s.attempted_at > now() - p_window),
                    '-infinity'::timestamptz))
$$;

create or replace function public.is_login_locked(p_key text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  p record;
begin
  if p_key is null or btrim(p_key) = '' then
    return false;
  end if;
  select * into p from private.login_key_policy(p_key);
  return private.login_failures(p_key, p.window_interval) >= p.max_failures;
end;
$$;

-- Extra delay before checking a password for this phone key (0 when there were no recent failures).
create or replace function public.login_backoff_ms(p_phone_key text)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  if p_phone_key is null or btrim(p_phone_key) = '' then
    return 0;
  end if;
  n := private.login_failures(p_phone_key, interval '15 minutes');
  if n <= 0 then
    return 0;
  end if;
  return least(5000, (100 * power(2, least(n - 1, 16)))::integer);
end;
$$;

revoke all on function private.login_key_policy(text) from public, anon, authenticated;
revoke all on function private.login_failures(text, interval) from public, anon, authenticated;
revoke all on function public.is_login_locked(text) from public, anon, authenticated;
revoke all on function public.login_backoff_ms(text) from public, anon, authenticated;
grant execute on function public.is_login_locked(text) to service_role;
grant execute on function public.login_backoff_ms(text) to service_role;

-- the old fixed policy helper is no longer used
drop function if exists private.login_lock_policy();
