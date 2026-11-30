'use client';
import { useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CmsClientProvider, isCmsError } from '@cms/api';
import { Toaster } from 'sonner';
import { getCmsClient } from './cms-client';

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 15_000,
            refetchOnWindowFocus: true,
            retry: (count, err) => {
              if (isCmsError(err) && ['AUTH', 'NOT_FOUND', 'VALIDATION', 'TOO_MANY_ATTEMPTS'].includes(err.code)) return false;
              return count < 2;
            },
          },
        },
      }),
  );
  const [client] = useState(getCmsClient);
  return (
    <QueryClientProvider client={queryClient}>
      <CmsClientProvider client={client}>
        {children}
        <Toaster richColors position="top-right" closeButton duration={6000} toastOptions={{ style: { fontSize: '1rem' } }} />
      </CmsClientProvider>
    </QueryClientProvider>
  );
}
