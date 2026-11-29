/**
 * POST /functions/v1/phone-login   (verify_jwt = false; called with the anon key)
 * Body: { phone: string, password: string }
 * → 200 { access_token, refresh_token }   (client calls supabase.auth.setSession)
 * → 401 { error: 'INVALID_CREDENTIALS' } for ANY credential failure (unknown phone, wrong password, bad input)
 * → 429 { error: 'TOO_MANY_ATTEMPTS' } (Retry-After: 900) when a throttle key is locked, or when GoTrue itself
 *        rate-limits the sign-in.
 *
 * Throttling (migration 20261129000017_login_throttle_tiers.sql), keys recorded for every attempt:
 *   pip:+<phone>|<ip>  5 failures / 15 min → locked (primary lock: one attacker only locks their own IP for that number)
 *   ip:<ip>           20 failures / 15 min → locked (one IP spraying many numbers)
 *   phone:+<phone>    50 failures / 1 hour → locked (distributed attack), plus an exponential delay before the password
 *                     check (100 ms · 2^(n-1), max 5 s) for the number's failures in the last 15 minutes.
 * The IP is the first x-forwarded-for entry ('unknown' when absent).
 *
 * The phone → email lookup runs server-side with the service role so emails are never exposed.
 * Every response is padded to the same minimum duration so unknown phones and wrong passwords
 * are indistinguishable by body or timing (no user enumeration). Failures are recorded for unknown
 * numbers too, so locks and delays never reveal whether a number is registered.
 */
import { corsHeaders, handlePreflight } from '../_shared/cors.ts';
import { json, methodNotAllowed, sleep } from '../_shared/http.ts';
import { adminClient, anonClient } from '../_shared/supabase.ts';

const MIN_RESPONSE_MS = 900;
const JITTER_MS = 100;
const LOCK_SECONDS = 15 * 60;
const MAX_BACKOFF_MS = 5000;

type Tokens = { access_token: string; refresh_token: string };
type Outcome = { kind: 'ok'; tokens: Tokens } | { kind: 'fail' } | { kind: 'rate_limited' };

/** digits only; 10 digits → '91' + digits; strips leading 0 (trunk prefix) / 00 (intl prefix). */
export function normalizePhoneDigits(input: string): string | null {
  let d = input.replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  if (d.length === 10) d = `91${d}`;
  if (d.length < 10 || d.length > 15) return null;
  return d;
}

/** Stored forms we accept for a normalised number. profiles.phone is E.164 (migration 20261129000014);
 *  the bare-digit form is kept for databases that have not been normalised yet. */
export function phoneCandidates(digits: string): string[] {
  return [`+${digits}`, digits];
}

/** First x-forwarded-for entry (the original client as reported by the gateway), sanity-checked. */
export function clientIp(req: Request): string | null {
  const xff = req.headers.get('x-forwarded-for');
  if (!xff) return null;
  const first = xff.split(',')[0]?.trim() ?? '';
  if (!first || first.length > 45 || !/^[0-9a-fA-F:.]+$/.test(first)) return null;
  return first.toLowerCase();
}

async function anyLocked(keys: string[]): Promise<boolean> {
  const admin = adminClient();
  const results = await Promise.all(keys.map((k) => admin.rpc('is_login_locked', { p_key: k })));
  for (const r of results) {
    if (r.error) throw new Error(`is_login_locked failed: ${r.error.message}`);
    if (r.data === true) return true;
  }
  return false;
}

async function backoffMs(phoneKey: string | null): Promise<number> {
  if (!phoneKey) return 0;
  const { data, error } = await adminClient().rpc('login_backoff_ms', { p_phone_key: phoneKey });
  if (error) throw new Error(`login_backoff_ms failed: ${error.message}`);
  return Math.min(MAX_BACKOFF_MS, Math.max(0, Number(data) || 0));
}

async function record(keys: string[], success: boolean): Promise<void> {
  const admin = adminClient();
  const results = await Promise.all(keys.map((k) => admin.rpc('record_login_attempt', { p_key: k, p_success: success })));
  for (const r of results) if (r.error) console.error('record_login_attempt failed', r.error.message);
}

async function attempt(digits: string, password: string): Promise<Outcome> {
  const admin = adminClient();
  // deterministic order + unique match required: two profiles sharing a number is never a login
  const { data: profiles, error } = await admin
    .from('profiles')
    .select('id, email')
    .in('phone', phoneCandidates(digits))
    .order('id', { ascending: true })
    .limit(2);
  if (error) {
    console.error('profile lookup failed', error.message);
    return { kind: 'fail' };
  }
  if (!profiles || profiles.length !== 1) {
    if (profiles && profiles.length > 1) console.error('phone-login: phone matches more than one profile; refusing');
    return { kind: 'fail' };
  }

  const p = profiles[0]!;
  let email = p.email as string | null;
  if (!email) {
    const { data: u } = await admin.auth.admin.getUserById(p.id as string);
    email = u?.user?.email ?? null;
  }
  if (!email) return { kind: 'fail' };

  const { data, error: signErr } = await anonClient().auth.signInWithPassword({ email, password });
  if (!signErr && data.session) {
    return { kind: 'ok', tokens: { access_token: data.session.access_token, refresh_token: data.session.refresh_token } };
  }
  if ((signErr as { status?: number } | null)?.status === 429) return { kind: 'rate_limited' };
  return { kind: 'fail' };
}

function noStore(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra },
  });
}

Deno.serve(async (req) => {
  const pre = handlePreflight(req);
  if (pre) return pre;
  if (req.method !== 'POST') return methodNotAllowed();

  const started = Date.now();
  let outcome: Outcome | { kind: 'locked' } = { kind: 'fail' };
  try {
    const body = (await req.json().catch(() => null)) as { phone?: unknown; password?: unknown } | null;
    const phone = typeof body?.phone === 'string' ? body.phone : null;
    const password = typeof body?.password === 'string' ? body.password : null;
    const digits = phone ? normalizePhoneDigits(phone) : null;
    const ip = clientIp(req);
    const phoneKey = digits ? `phone:+${digits}` : null;
    const pairKey = digits ? `pip:+${digits}|${ip ?? 'unknown'}` : null;
    const keys = [pairKey, ip ? `ip:${ip}` : null, phoneKey].filter((k): k is string => !!k);

    if (keys.length && (await anyLocked(keys))) {
      // locked: never touch the password, so a lock leaks nothing about the account
      outcome = { kind: 'locked' };
    } else if (!digits || !password || password.length > 256) {
      outcome = { kind: 'fail' };
      await record(keys, false);
    } else {
      // slows distributed guessing against one number; same delay for known and unknown numbers
      const delay = await backoffMs(phoneKey);
      if (delay > 0) await sleep(delay);
      outcome = await attempt(digits, password);
      if (outcome.kind !== 'rate_limited') await record(keys, outcome.kind === 'ok');
    }
  } catch (e) {
    console.error('phone-login error', e instanceof Error ? e.message : e);
    outcome = { kind: 'fail' }; // fail closed
  }

  // constant-ish duration for success and every failure path
  const wait = MIN_RESPONSE_MS + Math.floor(Math.random() * JITTER_MS) - (Date.now() - started);
  if (wait > 0) await sleep(wait);

  if (outcome.kind === 'ok') return json(outcome.tokens, 200);
  if (outcome.kind === 'locked' || outcome.kind === 'rate_limited') {
    return noStore(429, { error: 'TOO_MANY_ATTEMPTS' }, { 'Retry-After': String(LOCK_SECONDS) });
  }
  return noStore(401, { error: 'INVALID_CREDENTIALS' });
});
