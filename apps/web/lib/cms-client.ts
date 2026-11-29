import { createHttpClient, type HttpCmsClient } from '@cms/api/http';

/**
 * API origin. Empty = same origin (the phone serves both the portal and /api). In `pnpm dev` the dev script sets
 * NEXT_PUBLIC_API_BASE=http://localhost:8787 (the devserver allows that origin with CORS in dev only).
 */
export const API_BASE = process.env.NEXT_PUBLIC_API_BASE ?? '';

let browserClient: HttpCmsClient | null = null;

/** One transport per tab (the pairing token lives in sessionStorage). The prerender pass gets a throwaway client. */
export function getCmsClient(): HttpCmsClient {
  if (typeof window === 'undefined') return createHttpClient({ baseUrl: API_BASE });
  browserClient ??= createHttpClient({ baseUrl: API_BASE });
  return browserClient;
}
