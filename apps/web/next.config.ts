import type { NextConfig } from 'next';

const isDev = process.env.NODE_ENV !== 'production';
const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54321').replace(/\/+$/, '');

/** Origin of the Supabase project plus its websocket form (Realtime). */
function supabaseSources(raw: string): string[] {
  try {
    const u = new URL(raw);
    const ws = `${u.protocol === 'https:' ? 'wss:' : 'ws:'}//${u.host}`;
    return [u.origin, ws];
  } catch {
    return [];
  }
}

const [supabaseOrigin = '', supabaseWs = ''] = supabaseSources(supabaseUrl);

/**
 * Content-Security-Policy.
 * - connect-src: API/Auth/Storage/Functions on the Supabase origin, Realtime over ws(s):, plus ws: in dev for HMR.
 * - img-src / frame-src: signed-URL previews (images, PDF iframe) are served from the Supabase origin; blob: for
 *   locally generated object URLs (report downloads).
 * - script-src: Next.js (App Router) injects inline bootstrap scripts, so 'unsafe-inline' is required without a
 *   nonce-based middleware; 'unsafe-eval' only in development (React refresh).
 * - style-src 'unsafe-inline': Next/Recharts/Radix set inline styles.
 */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${supabaseOrigin}`.trim(),
  "font-src 'self' data:",
  `connect-src 'self' ${supabaseOrigin} ${supabaseWs}${isDev ? ' ws: wss:' : ''}`.trim(),
  `frame-src 'self' blob: ${supabaseOrigin}`.trim(),
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  ...(!isDev && supabaseUrl.startsWith('https:') ? ['upgrade-insecure-requests'] : []),
].join('; ');

const securityHeaders = [
  { key: 'Content-Security-Policy', value: csp },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ['@cms/shared', '@cms/api', '@cms/db-types'],
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default nextConfig;
