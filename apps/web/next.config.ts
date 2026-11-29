import type { NextConfig } from 'next';

/**
 * Static export (phone-server edition): `next build` writes plain files to out/, which the phone (APK assets `web/`)
 * or apps/devserver serves. No server runtime, so no middleware, headers(), rewrites or image optimisation.
 * Security headers incl. the hash-based CSP come from out/_headers.json (scripts/generate-headers.mjs) and the
 * phone's own response headers.
 */
const nextConfig: NextConfig = {
  output: 'export',
  trailingSlash: true,
  images: { unoptimized: true },
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ['@cms/shared', '@cms/api'],
};

export default nextConfig;
