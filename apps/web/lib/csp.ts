/**
 * Content-Security-Policy for the web portal. Built per request in `middleware.ts` with a fresh nonce.
 *
 * - script-src: 'nonce-…' + 'strict-dynamic'. Next.js (App Router) reads the nonce from the request's CSP header and
 *   puts it on its own inline/bootstrap scripts; scripts they load are trusted via 'strict-dynamic'. No 'unsafe-inline'.
 *   'unsafe-eval' only in development (React refresh / webpack eval source maps).
 * - style-src keeps 'unsafe-inline': React `style={}` attributes (upload progress bar), Radix and Recharts set inline styles,
 *   and nonces cannot cover style attributes.
 * - connect-src: the Supabase origin (REST/Auth/Storage/Functions) and its ws(s): origin (Realtime); ws: in dev for HMR.
 * - img-src / frame-src: signed-URL previews (image, PDF iframe) come from the Supabase origin; blob: for local object URLs.
 */
export function supabaseSources(raw: string): { origin: string; ws: string } | null {
  try {
    const u = new URL(raw);
    return { origin: u.origin, ws: `${u.protocol === 'https:' ? 'wss:' : 'ws:'}//${u.host}` };
  } catch {
    return null;
  }
}

export function buildCsp(nonce: string, opts: { isDev: boolean; supabaseUrl: string }): string {
  const sb = supabaseSources(opts.supabaseUrl);
  const origin = sb?.origin ?? '';
  const ws = sb?.ws ?? '';
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${opts.isDev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${origin}`.trim(),
    "font-src 'self' data:",
    `connect-src 'self' ${origin} ${ws}${opts.isDev ? ' ws: wss:' : ''}`.trim(),
    `frame-src 'self' blob: ${origin}`.trim(),
    "media-src 'self' blob:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(!opts.isDev && origin.startsWith('https:') ? ['upgrade-insecure-requests'] : []),
  ].join('; ');
}

/** 128-bit random nonce, base64 (works in the Edge middleware runtime and Node). */
export function makeNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}
