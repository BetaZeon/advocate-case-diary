import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';

function env(name: string): string {
  const v = Deno.env.get(name);
  if (!v) throw new Error(`Missing environment variable ${name}`);
  return v;
}

const NO_SESSION = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } as const;

/**
 * Client that acts AS the calling user: anon key + the caller's Authorization header,
 * so every query/RPC runs under RLS as `authenticated` with auth.uid() = caller.
 */
export function userClient(authorization: string): SupabaseClient {
  return createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), {
    auth: NO_SESSION,
    global: { headers: { Authorization: authorization } },
  });
}

/** Plain anon-key client (used for password sign-in on behalf of phone-login). */
export function anonClient(): SupabaseClient {
  return createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), { auth: NO_SESSION });
}

/** Service-role client — bypasses RLS. Server-side only; never use it to serve user data. */
export function adminClient(): SupabaseClient {
  return createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: NO_SESSION });
}

/**
 * Keys accepted as "service role" credentials: the legacy service_role JWT and, if the platform
 * provides them, the new opaque secret keys (sb_secret_...).
 */
export function serviceKeys(): string[] {
  const keys: string[] = [];
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (legacy) keys.push(legacy);
  for (const name of ['SUPABASE_SECRET_KEY', 'SUPABASE_INTERNAL_SECRET_KEY']) {
    const v = Deno.env.get(name);
    if (v) keys.push(v);
  }
  const many = Deno.env.get('SUPABASE_SECRET_KEYS'); // JSON object { name: key } on hosted projects
  if (many) {
    try {
      for (const v of Object.values(JSON.parse(many) as Record<string, unknown>)) if (typeof v === 'string' && v) keys.push(v);
    } catch {
      /* ignore malformed */
    }
  }
  return keys;
}
