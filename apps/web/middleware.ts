import { NextResponse, type NextRequest } from 'next/server';
import { buildCsp, makeNonce } from './lib/csp';

/**
 * Per-request CSP nonce (Next.js App Router pattern): the CSP goes on the request (Next reads the nonce from it and
 * applies it to the framework's scripts) and on the response. Pages render dynamically so every HTML response gets
 * its own nonce (the root layout reads `headers()`).
 */
export function middleware(request: NextRequest) {
  const nonce = makeNonce();
  const csp = buildCsp(nonce, {
    isDev: process.env.NODE_ENV !== 'production',
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:54321',
  });
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', csp);
  return response;
}

export const config = {
  matcher: [
    {
      source: '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|svg|ico|webp|txt)$).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
