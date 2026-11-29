-- Phone-login throttle tiers (migration 20261129000017): per (phone, IP), per IP, per phone + backoff.
begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

create function pg_temp.fail(p_key text, p_n integer, p_ago interval default interval '1 minute') returns void
language sql as $$
  insert into private.login_attempts (key, success, attempted_at)
  select p_key, false, now() - p_ago from generate_series(1, p_n)
$$;

-- per (phone, IP): 5 failures / 15 minutes
select pg_temp.fail('pip:+919000000111|10.0.0.1', 4);
select is(public.is_login_locked('pip:+919000000111|10.0.0.1'), false, 'pair: 4 failures not locked');
select pg_temp.fail('pip:+919000000111|10.0.0.1', 1);
select is(public.is_login_locked('pip:+919000000111|10.0.0.1'), true, 'pair: 5 failures lock that phone from that IP');
select is(public.is_login_locked('pip:+919000000111|10.0.0.2'), false, 'pair lock does not affect the same phone from another IP');
select pg_temp.fail('pip:+919000000112|10.0.0.9', 5, interval '20 minutes');
select is(public.is_login_locked('pip:+919000000112|10.0.0.9'), false, 'pair failures older than 15 minutes expire');

-- per IP: 20 failures / 15 minutes
select pg_temp.fail('ip:10.0.0.3', 19);
select is(public.is_login_locked('ip:10.0.0.3'), false, 'ip: 19 failures not locked');
select pg_temp.fail('ip:10.0.0.3', 1);
select is(public.is_login_locked('ip:10.0.0.3'), true, 'ip: 20 failures lock the IP');

-- per phone: 50 failures / 1 hour
select pg_temp.fail('phone:+919000000113', 49, interval '40 minutes');
select is(public.is_login_locked('phone:+919000000113'), false, 'phone: 49 failures in an hour not locked');
select pg_temp.fail('phone:+919000000113', 1);
select is(public.is_login_locked('phone:+919000000113'), true, 'phone: 50 failures in an hour lock the number');

-- success resets the count
insert into private.login_attempts (key, success) values ('phone:+919000000113', true), ('pip:+919000000111|10.0.0.1', true);
select is(public.is_login_locked('phone:+919000000113'), false, 'a success clears the phone lock');
select is(public.is_login_locked('pip:+919000000111|10.0.0.1'), false, 'a success clears the pair lock');

-- exponential backoff for the phone key (failures in the last 15 minutes), capped at 5 s
select is(public.login_backoff_ms('phone:+919000000114'), 0, 'no failures → no delay');
select pg_temp.fail('phone:+919000000114', 1);
select is(public.login_backoff_ms('phone:+919000000114'), 100, '1 failure → 100 ms');
select pg_temp.fail('phone:+919000000114', 4);
select is(public.login_backoff_ms('phone:+919000000114'), 1600, '5 failures → 1.6 s');
select pg_temp.fail('phone:+919000000114', 20);
select is(public.login_backoff_ms('phone:+919000000114'), 5000, 'capped at 5 s');

-- admin unlock + privileges
select is(public.clear_login_attempts('ip:10.0.0.3'), 20, 'clear_login_attempts removes the key''s rows');
set local role authenticated;
select throws_ok($$select public.is_login_locked('ip:1')$$, '42501', null, 'is_login_locked is service-role only');
select throws_ok($$select public.login_backoff_ms('phone:+91')$$, '42501', null, 'login_backoff_ms is service-role only');

select * from finish();
rollback;
