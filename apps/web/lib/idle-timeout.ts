/**
 * Automatic disconnect after inactivity (BRD §17.2). The phone also expires tokens after 30 idle minutes; this client
 * timer warns first and then logs out (POST /api/logout) so both sides agree.
 * One constant controls the policy; the warning dialog appears IDLE_WARNING_MS before sign-out.
 * Activity is shared across tabs (localStorage + BroadcastChannel), so working in one tab keeps every tab signed in,
 * and signing out (manually or by timeout) in one tab signs out all of them.
 */
export const IDLE_TIMEOUT_MS = 30 * 60 * 1000;
export const IDLE_WARNING_MS = 60 * 1000;
/** While active, ping the phone at most this often so its 30-minute token idle clock is reset by real activity. */
export const KEEPALIVE_MS = 5 * 60 * 1000;

export const LAST_ACTIVITY_KEY = 'cms:last-activity';
/** Test hook: a localStorage value (ms) that may only SHORTEN the timeout (never extend it). */
export const IDLE_OVERRIDE_KEY = 'cms:idle-timeout-ms';
export const IDLE_CHANNEL = 'cms-session';

/** Effective timeout: the override only applies when it is a positive number below the default. */
export function effectiveTimeout(override: string | null | undefined, base = IDLE_TIMEOUT_MS): number {
  const n = Number(override);
  return Number.isFinite(n) && n > 0 && n < base ? Math.floor(n) : base;
}

/** Warning lead time, scaled down for very short (test) timeouts. */
export function warningLead(timeout: number): number {
  return Math.min(IDLE_WARNING_MS, Math.floor(timeout / 2));
}

export type IdlePhase = { phase: 'active' } | { phase: 'warning'; remainingMs: number } | { phase: 'expired' };

/** Pure state function: where are we given the last activity time? */
export function idlePhase(now: number, lastActivity: number, timeout: number): IdlePhase {
  const remaining = lastActivity + timeout - now;
  if (remaining <= 0) return { phase: 'expired' };
  if (remaining <= warningLead(timeout)) return { phase: 'warning', remainingMs: remaining };
  return { phase: 'active' };
}
