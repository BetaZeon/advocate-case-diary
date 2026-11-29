/**
 * Parsing of the password-recovery deep link (cmsmobile://reset-password…) that GoTrue redirects to.
 * Pure TS so it is unit-tested; the screen performs the resulting Supabase call.
 *
 *  - implicit flow: cmsmobile://reset-password#access_token=…&refresh_token=…&type=recovery
 *  - PKCE flow:     cmsmobile://reset-password?code=…
 *  - failure:       cmsmobile://reset-password#error=access_denied&error_code=otp_expired&error_description=…
 */

/** Must be listed in supabase/config.toml [auth] additional_redirect_urls (cmsmobile://**). */
export const PASSWORD_RESET_REDIRECT = 'cmsmobile://reset-password';

export type RecoveryLink =
  | { kind: 'tokens'; accessToken: string; refreshToken: string; type: string | null }
  | { kind: 'code'; code: string }
  | { kind: 'error'; message: string; code: string | null }
  | { kind: 'none' };

function parseParams(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of s.split('&')) {
    if (!part) continue;
    const i = part.indexOf('=');
    const k = decodeURIComponent((i >= 0 ? part.slice(0, i) : part).replace(/\+/g, ' '));
    const v = i >= 0 ? decodeURIComponent(part.slice(i + 1).replace(/\+/g, ' ')) : '';
    out[k] = v;
  }
  return out;
}

export function parseRecoveryLink(url: string | null | undefined): RecoveryLink {
  if (!url) return { kind: 'none' };
  const hashAt = url.indexOf('#');
  const hash = hashAt >= 0 ? url.slice(hashAt + 1) : '';
  const beforeHash = hashAt >= 0 ? url.slice(0, hashAt) : url;
  const qAt = beforeHash.indexOf('?');
  const query = qAt >= 0 ? beforeHash.slice(qAt + 1) : '';
  // Fragment wins (implicit flow); errors may arrive in either part.
  const p = { ...parseParams(query), ...parseParams(hash) };

  if (p.error || p.error_description || p.error_code) {
    const code = p.error_code || p.error || null;
    const message =
      code === 'otp_expired'
        ? 'This reset link has expired or was already used. Request a new one.'
        : p.error_description || 'The reset link is invalid. Request a new one.';
    return { kind: 'error', message, code };
  }
  if (p.access_token && p.refresh_token) {
    return { kind: 'tokens', accessToken: p.access_token, refreshToken: p.refresh_token, type: p.type || null };
  }
  if (p.code) return { kind: 'code', code: p.code };
  return { kind: 'none' };
}

/** True for links aimed at the reset screen (any of cmsmobile://reset-password, exp+case-diary://reset-password, …/--/reset-password). */
export function isResetPasswordLink(url: string | null | undefined): boolean {
  if (!url) return false;
  const path = url.split(/[?#]/)[0] ?? '';
  return /(^|[/:])reset-password\/?$/.test(path);
}
