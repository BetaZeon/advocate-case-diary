/**
 * POST /functions/v1/phone-login   (verify_jwt = false; called with the anon key)
 * Body: { phone: string, password: string }
 * → 200 { access_token, refresh_token }   (client calls supabase.auth.setSession)
 * → 401 { error: 'INVALID_CREDENTIALS' } for ANY failure (unknown phone, wrong password, bad input)
 *
 * The phone → email lookup runs server-side with the service role so emails are never exposed.
 * Every response is padded to the same minimum duration so unknown phones and wrong passwords
 * are indistinguishable by body or timing (no user enumeration).
 */
import { corsHeaders, handlePreflight } from '../_shared/cors.ts';
import { json, methodNotAllowed, sleep } from '../_shared/http.ts';
import { adminClient, anonClient } from '../_shared/supabase.ts';

const MIN_RESPONSE_MS = 900;
const JITTER_MS = 100;

/** digits only; 10 digits → '91' + digits; strips leading 0 (trunk prefix) / 00 (intl prefix). */
export function normalizePhoneDigits(input: string): string | null {
  let d = input.replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  if (d.length === 10) d = `91${d}`;
  if (d.length < 10 || d.length > 15) return null;
  return d;
}

/** All stored forms we accept for a normalised number (GoTrue stores phones without '+'). */
export function phoneCandidates(digits: string): string[] {
  const set = new Set<string>([`+${digits}`, digits]);
  if (digits.startsWith('91') && digits.length === 12) {
    const local = digits.slice(2);
    set.add(local);
    set.add(`0${local}`);
    set.add(`+91 ${local}`);
    set.add(`+91 ${local.slice(0, 5)} ${local.slice(5)}`);
  }
  return [...set];
}

async function attempt(phone: unknown, password: unknown): Promise<{ access_token: string; refresh_token: string } | null> {
  if (typeof phone !== 'string' || typeof password !== 'string' || !password || password.length > 256) return null;
  const digits = normalizePhoneDigits(phone);
  if (!digits) return null;

  const admin = adminClient();
  const { data: profiles, error } = await admin
    .from('profiles')
    .select('id, email')
    .in('phone', phoneCandidates(digits))
    .limit(3);
  if (error) {
    console.error('profile lookup failed', error.message);
    return null;
  }

  for (const p of profiles ?? []) {
    let email = p.email as string | null;
    if (!email) {
      const { data: u } = await admin.auth.admin.getUserById(p.id as string);
      email = u?.user?.email ?? null;
    }
    if (!email) continue;
    const { data, error: signErr } = await anonClient().auth.signInWithPassword({ email, password });
    if (!signErr && data.session) {
      return { access_token: data.session.access_token, refresh_token: data.session.refresh_token };
    }
  }
  return null;
}

Deno.serve(async (req) => {
  const pre = handlePreflight(req);
  if (pre) return pre;
  if (req.method !== 'POST') return methodNotAllowed();

  const started = Date.now();
  let result: { access_token: string; refresh_token: string } | null = null;
  try {
    const body = (await req.json().catch(() => null)) as { phone?: unknown; password?: unknown } | null;
    result = await attempt(body?.phone, body?.password);
  } catch (e) {
    console.error('phone-login error', e instanceof Error ? e.message : e);
    result = null;
  }

  // constant-ish duration for success and every failure path
  const wait = MIN_RESPONSE_MS + Math.floor(Math.random() * JITTER_MS) - (Date.now() - started);
  if (wait > 0) await sleep(wait);

  if (result) return json(result, 200);
  return new Response(JSON.stringify({ error: 'INVALID_CREDENTIALS' }), {
    status: 401,
    headers: { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
});
