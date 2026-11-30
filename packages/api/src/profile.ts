import { z } from 'zod';
import type { Profile } from '@cms/shared';
import type { AuthState, CmsClient, PairOptions, PairResult } from './client';
import { CmsError } from './errors';
import { parseOrThrow, toCmsError } from './errors';
import { call } from './internal';

// ---------------------------------------------------------------- pairing (web portal)

/** Current auth state of the client (local: 'unlocked'; http: 'unknown' | 'unpaired' | 'paired'). */
export function getAuthState(client: CmsClient): AuthState {
  return client.auth.getState();
}

/** http: pair this browser with the 6-digit code shown on the phone. VALIDATION for a malformed code, AUTH for a wrong
 *  one, TOO_MANY_ATTEMPTS when pairing is locked (err.retryAfterSeconds). */
export async function pair(client: CmsClient, code: string, deviceNameOrOptions?: string | PairOptions): Promise<PairResult> {
  try {
    return await client.auth.pair(code, deviceNameOrOptions);
  } catch (e) {
    throw toCmsError(e);
  }
}

/** http: unlock a remembered laptop with the phone's app PIN. AUTH = wrong PIN (still locked; detail 'LOCKED') or
 *  forgotten after too many wrong PINs (state 'unpaired'); TOO_MANY_ATTEMPTS = PIN lockout (err.retryAfterSeconds). */
export async function unlock(client: CmsClient, pin: string): Promise<void> {
  if (!client.auth.unlock) throw new CmsError('VALIDATION', 'Unlocking with the app PIN is only used by the web portal.');
  try {
    await client.auth.unlock(pin);
  } catch (e) {
    throw toCmsError(e);
  }
}

/** http: lock a remembered laptop now (it then needs the app PIN); an ordinary session is disconnected. */
export async function lock(client: CmsClient): Promise<void> {
  if (client.auth.lock) await client.auth.lock();
  else await client.auth.logout();
}

/** http: is this browser's token a remembered one ("Remember this laptop")? */
export function isRemembered(client: CmsClient): boolean {
  return client.auth.isRemembered?.() ?? false;
}

/** http: revoke this browser's token (best effort) and forget it. local: no-op. */
export async function logout(client: CmsClient): Promise<void> {
  await client.auth.logout();
}

/** http: verifies the stored token with the phone → 'paired' | 'unpaired' (NETWORK when unreachable). */
export async function checkSession(client: CmsClient): Promise<AuthState> {
  try {
    return await client.auth.checkSession();
  } catch (e) {
    throw toCmsError(e);
  }
}

// ---------------------------------------------------------------- profile

/** The advocate's profile (single local user). */
export async function getProfile(client: CmsClient): Promise<Profile> {
  return call(client, 'get_profile', {});
}

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : v === undefined ? undefined : null));

export const profileUpdateSchema = z.object({
  full_name: optionalText(120),
  email: z
    .string()
    .trim()
    .max(254)
    .nullish()
    .transform((v) => (v ? v.toLowerCase() : v === undefined ? undefined : null))
    .refine((v) => !v || z.string().email().safeParse(v).success, 'Enter a valid email address'),
  phone: z
    .string()
    .trim()
    .max(20)
    .nullish()
    .transform((v) => (v ? v : v === undefined ? undefined : null))
    .refine((v) => !v || isPhoneIdentifier(v), 'Enter a valid mobile number'),
});
export type ProfileUpdateInput = z.input<typeof profileUpdateSchema>;

/** Partial update of name / email / phone ('' or null clears a field). Phone numbers are normalised to E.164. */
export async function updateProfile(client: CmsClient, patch: ProfileUpdateInput): Promise<Profile> {
  const parsed = parseOrThrow(profileUpdateSchema, patch);
  const args: { full_name?: string | null; email?: string | null; phone?: string | null } = {};
  if ('full_name' in patch) args.full_name = parsed.full_name ?? null;
  if ('email' in patch) args.email = parsed.email ?? null;
  if ('phone' in patch) args.phone = parsed.phone ? normalizePhone(parsed.phone) : null;
  return call(client, 'update_profile', args);
}

// ---------------------------------------------------------------- changes

/** Monotonic counter bumped by every committed write on the phone. */
export async function getChangeVersion(client: CmsClient): Promise<number> {
  return call(client, 'get_change_version', {});
}

/** `cb(version)` after every committed write (local: engine.onChange; http: long-poll). Returns unsubscribe. */
export function subscribeChanges(client: CmsClient, cb: (version: number) => void): () => void {
  return client.subscribeChanges(cb);
}

// ---------------------------------------------------------------- phone number helpers

/** True when the identifier looks like a phone number: only digits/+/spaces/-/() and ≥10 digits. */
export function isPhoneIdentifier(identifier: string): boolean {
  const s = identifier.trim();
  if (!/^\+?[\d\s\-()]+$/.test(s)) return false;
  return s.replace(/\D/g, '').length >= 10;
}

/** Normalise to E.164, assuming India (+91) when no country code is given ("98765 43210" → "+919876543210"). */
export function normalizePhone(input: string): string {
  const s = input.trim();
  const digits = s.replace(/\D/g, '');
  if (s.startsWith('+')) return `+${digits}`;
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `+91${digits.slice(1)}`;
  if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`;
  return `+${digits}`;
}
