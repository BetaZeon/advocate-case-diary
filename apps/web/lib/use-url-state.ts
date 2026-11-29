'use client';
import { useCallback } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { normalizePath } from './routes';

/** Read/merge URL search params (null/'' removes a key). Uses router.replace to avoid history spam. */
export function useUrlState() {
  const params = useSearchParams();
  const router = useRouter();
  const raw = usePathname();
  // static export uses trailingSlash: always navigate to the directory form (/queues/x/?q=…)
  const path = normalizePath(raw);
  const pathname = path === '/' ? '/' : `${path}/`;
  const set = useCallback(
    (patch: Record<string, string | number | null | undefined>, opts: { resetPage?: boolean } = {}) => {
      const next = new URLSearchParams(params.toString());
      for (const [k, v] of Object.entries(patch)) {
        if (v === null || v === undefined || v === '') next.delete(k);
        else next.set(k, String(v));
      }
      if (opts.resetPage) next.delete('page');
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [params, router, pathname],
  );
  return { params, set };
}
