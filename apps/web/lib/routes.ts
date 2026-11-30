/**
 * Route helpers for the static export (`output: 'export'`, `trailingSlash: true`).
 * Dynamic segments became query params so every page is a plain HTML file the phone can serve:
 *   /cases/[id]        → /cases/view/?id=…
 *   /cases/[id]/edit   → /cases/edit/?id=…
 *   /companies/[id]    → /companies/view/?id=…
 */
export type CaseTab = 'overview' | 'tracking' | 'documents' | 'activity';

export function caseHref(id: string, tab?: CaseTab): string {
  const q = new URLSearchParams({ id });
  if (tab && tab !== 'overview') q.set('tab', tab);
  return `/cases/view/?${q.toString()}`;
}

export function caseEditHref(id: string): string {
  return `/cases/edit/?${new URLSearchParams({ id }).toString()}`;
}

export function companyHref(id: string): string {
  return `/companies/view/?${new URLSearchParams({ id }).toString()}`;
}

export function queueHref(queue: string, query?: Record<string, string>): string {
  const qs = query ? new URLSearchParams(query).toString() : '';
  return `/queues/${queue}/${qs ? `?${qs}` : ''}`;
}

/** usePathname() without the trailing slash (except for "/"). */
export function normalizePath(pathname: string | null | undefined): string {
  if (!pathname) return '/';
  return pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
}

/** Pairing page with a safe return target. */
export type PairReason = 'idle' | 'expired' | 'logout' | 'forgotten';

export function pairHref(next?: string | null, reason?: PairReason): string {
  const q = new URLSearchParams();
  if (next && next !== '/' && !next.startsWith('/pair')) q.set('next', next);
  if (reason) q.set('reason', reason);
  const qs = q.toString();
  return `/pair/${qs ? `?${qs}` : ''}`;
}

/** /email/compose/?company=…[&cases=id,id] — reminder about Jawabdawa Pending cases of one company. */
export function emailComposeHref(companyId: string, caseIds?: readonly string[]): string {
  const q = new URLSearchParams({ company: companyId });
  if (caseIds && caseIds.length > 0) q.set('cases', caseIds.join(','));
  return `/email/compose/?${q.toString()}`;
}
