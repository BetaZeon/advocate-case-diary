const FALLBACK = '/dashboard/';

/**
 * Post-pairing redirect target from the `?next=` param, restricted to this origin.
 * Rejects backslashes and control characters (browsers treat `/\evil.com` and `/\t/evil.com` as
 * protocol-relative), resolves the value against `origin`, requires the same origin and returns only
 * pathname + search + hash. Anything else → '/dashboard/'.
 */
export function safeNext(next: string | null | undefined, origin: string): string {
  if (!next || next.length > 2048) return FALLBACK;
  if (/[\\\u0000-\u001f\u007f]/.test(next)) return FALLBACK;
  if (!next.startsWith('/') || next.startsWith('//')) return FALLBACK;
  let url: URL;
  try {
    url = new URL(next, origin);
  } catch {
    return FALLBACK;
  }
  if (url.origin !== new URL(origin).origin) return FALLBACK;
  const target = `${url.pathname}${url.search}${url.hash}`;
  return target.startsWith('/') && !target.startsWith('//') ? target : FALLBACK;
}
