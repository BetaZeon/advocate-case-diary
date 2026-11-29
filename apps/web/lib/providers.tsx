'use client';
import { useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CmsClientProvider, createCmsClient, isCmsError, type CmsClient } from '@cms/api';
import { Toaster } from 'sonner';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from './env';

let browserClient: CmsClient | null = null;

function getClient(): CmsClient {
  if (typeof window === 'undefined') {
    // Prerender pass: a throwaway client (no session); real work happens in the browser.
    return createCmsClient({ url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY || 'anon', detectSessionInUrl: false });
  }
  browserClient ??= createCmsClient({ url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY });
  return browserClient;
}

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 15_000,
            refetchOnWindowFocus: true,
            retry: (count, err) => {
              if (isCmsError(err) && ['AUTH', 'NOT_FOUND', 'VALIDATION'].includes(err.code)) return false;
              return count < 2;
            },
          },
        },
      }),
  );
  const [client] = useState(getClient);
  return (
    <QueryClientProvider client={queryClient}>
      <CmsClientProvider client={client}>
        {children}
        <Toaster richColors position="top-right" closeButton />
      </CmsClientProvider>
    </QueryClientProvider>
  );
}
