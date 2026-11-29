import type { Session, User } from '@supabase/supabase-js';
import { EDGE_FUNCTIONS, type PhoneLoginResponse, type Profile } from '@cms/shared';
import type { CmsClient } from './client';
import { CmsError, toCmsError } from './errors';
import { callRpc, db, run } from './internal';

/** True when the identifier looks like a phone number: only digits/+/spaces/-/() and ≥10 digits. */
export function isPhoneIdentifier(identifier: string): boolean {
  const s = identifier.trim();
  if (!/^\+?[\d\s\-()]+$/.test(s)) return false;
  return s.replace(/\D/g, '').length >= 10;
}

/**
 * Normalise to E.164. Assumes India (+91) when no country code is given:
 *  "98765 43210" → "+919876543210", "09876543210" → "+919876543210",
 *  "919876543210" → "+919876543210", "+44 7700 900123" → "+447700900123".
 */
export function normalizePhone(input: string): string {
  const s = input.trim();
  const digits = s.replace(/\D/g, '');
  if (s.startsWith('+')) return `+${digits}`;
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `+91${digits.slice(1)}`;
  if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`;
  return `+${digits}`;
}

/** Shown when phone-login (5 failures / 15 min lockout) or GoTrue answers 429. */
export const TOO_MANY_ATTEMPTS_MESSAGE = 'Too many attempts. Try again in 15 minutes.';

async function readFunctionError(error: unknown): Promise<{ status?: number; body?: unknown }> {
  const ctx = (error as { context?: unknown }).context;
  if (ctx && typeof (ctx as Response).json === 'function') {
    const res = ctx as Response;
    try {
      return { status: res.status, body: await res.clone().json() };
    } catch {
      return { status: res.status };
    }
  }
  return {};
}

/**
 * Sign in with email or Indian mobile number + password.
 * Phone → edge function `phone-login` (returns tokens) → auth.setSession.
 * Email → auth.signInWithPassword.
 */
export async function signIn(client: CmsClient, identifier: string, password: string): Promise<Session> {
  const id = identifier.trim();
  if (!id || !password) throw new CmsError('VALIDATION', 'Enter your email/mobile number and password.');

  if (isPhoneIdentifier(id)) {
    const phone = normalizePhone(id);
    let res: { data: unknown; error: unknown };
    try {
      res = await client.functions.invoke(EDGE_FUNCTIONS.phoneLogin, { body: { phone, password } });
    } catch (e) {
      throw toCmsError(e);
    }
    if (res.error) {
      const { status } = await readFunctionError(res.error);
      if (status === 401 || status === 400 || status === 404) {
        throw new CmsError('AUTH', 'Invalid mobile number or password.', { detail: 'INVALID_CREDENTIALS', sqlState: String(status) });
      }
      if (status === 429) throw new CmsError('AUTH', TOO_MANY_ATTEMPTS_MESSAGE, { detail: 'TOO_MANY_ATTEMPTS', sqlState: '429' });
      throw toCmsError(res.error);
    }
    const tokens = res.data as Partial<PhoneLoginResponse> | null;
    if (!tokens?.access_token || !tokens.refresh_token) {
      throw new CmsError('AUTH', 'Sign-in failed. Please try again.', { detail: 'phone-login returned no tokens' });
    }
    const { data, error } = await client.auth.setSession({
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token,
    });
    if (error) throw toCmsError(error);
    if (!data.session) throw new CmsError('AUTH', 'Sign-in failed. Please try again.');
    return data.session;
  }

  const { data, error } = await client.auth.signInWithPassword({ email: id.toLowerCase(), password });
  if (error) {
    if ((error as { status?: number }).status === 429) {
      throw new CmsError('AUTH', TOO_MANY_ATTEMPTS_MESSAGE, { detail: 'TOO_MANY_ATTEMPTS', sqlState: '429', cause: error });
    }
    throw toCmsError(error);
  }
  if (!data.session) throw new CmsError('AUTH', 'Sign-in failed. Please try again.');
  return data.session;
}

export async function signOut(client: CmsClient): Promise<void> {
  // local scope: signing out on one device must not end sessions on the other (web vs mobile)
  const { error } = await client.auth.signOut({ scope: 'local' });
  if (error) throw toCmsError(error);
}

/** Sends the reset email. `redirectTo` = web URL of the update-password page (or the app deep link). */
export async function sendPasswordReset(client: CmsClient, email: string, redirectTo?: string): Promise<void> {
  const { error } = await client.auth.resetPasswordForEmail(email.trim().toLowerCase(), redirectTo ? { redirectTo } : undefined);
  if (error) throw toCmsError(error);
}

/**
 * Sets a new password for the current session WITHOUT re-checking the old one.
 * Use only for the password-reset (recovery link) flow; signed-in users should call `changePassword`.
 */
export async function updatePassword(client: CmsClient, newPassword: string): Promise<void> {
  if (newPassword.length < 8) throw new CmsError('VALIDATION', 'Password must be at least 8 characters.');
  const { error } = await client.auth.updateUser({ password: newPassword });
  if (error) throw toCmsError(error);
}

/**
 * Signed-in password change. Re-authenticates with `signInWithPassword` (current user's email + currentPassword)
 * before calling `updateUser`, so a stolen/unattended session cannot silently change the password.
 * Wrong current password → CmsError AUTH "Current password is incorrect".
 */
export async function changePassword(client: CmsClient, currentPassword: string, newPassword: string): Promise<void> {
  if (!currentPassword) throw new CmsError('VALIDATION', 'Enter your current password.');
  if (newPassword.length < 8) throw new CmsError('VALIDATION', 'Password must be at least 8 characters.');
  const session = await getSession(client);
  if (!session) throw new CmsError('AUTH', 'You are not signed in.');
  const email = session.user.email;
  if (!email) {
    throw new CmsError('AUTH', 'This account has no email address, so the current password cannot be verified.', {
      detail: 'changePassword requires an email identity',
    });
  }

  let verify: { data: unknown; error: unknown };
  try {
    verify = await client.auth.signInWithPassword({ email, password: currentPassword });
  } catch (e) {
    throw toCmsError(e);
  }
  if (verify.error) {
    const err = toCmsError(verify.error);
    if (err.code === 'NETWORK') throw err;
    if ((verify.error as { status?: number }).status === 429) {
      throw new CmsError('AUTH', TOO_MANY_ATTEMPTS_MESSAGE, { detail: 'TOO_MANY_ATTEMPTS', sqlState: '429', cause: verify.error });
    }
    throw new CmsError('AUTH', 'Current password is incorrect', { detail: err.detail, sqlState: err.sqlState, cause: verify.error });
  }

  const { error } = await client.auth.updateUser({ password: newPassword });
  if (error) throw toCmsError(error);
}

/**
 * rpc set_profile_phone — sets (or clears, with null/'') the signed-in advocate's mobile number used by phone login.
 * The DB normalises to E.164 (+91 assumed for 10 digits) and returns the stored value.
 * Errors: VALIDATION (not a valid number), DUPLICATE (number used by another account).
 */
export async function setProfilePhone(client: CmsClient, phone: string | null): Promise<string | null> {
  const value = phone?.trim() ? phone.trim() : null;
  const stored = await callRpc(client, 'set_profile_phone', { p_phone: value });
  return stored ?? null;
}

/** Locally stored session (no network). null when signed out. */
export async function getSession(client: CmsClient): Promise<Session | null> {
  const { data, error } = await client.auth.getSession();
  if (error) throw toCmsError(error);
  return data.session;
}

/** Verified current user (network call to auth server). */
export async function getUser(client: CmsClient): Promise<User | null> {
  const { data, error } = await client.auth.getUser();
  if (error) {
    if ((error as { name?: string }).name === 'AuthSessionMissingError') return null;
    throw toCmsError(error);
  }
  return data.user;
}

/** The signed-in advocate's profile row, or null when signed out / not yet created. */
export async function getProfile(client: CmsClient): Promise<Profile | null> {
  const session = await getSession(client);
  if (!session) return null;
  const { data } = await run<Profile | null>(db(client).from('profiles').select('*').eq('id', session.user.id).maybeSingle());
  return data;
}

export type { Session, User };
