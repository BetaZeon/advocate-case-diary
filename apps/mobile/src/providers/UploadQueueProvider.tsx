import { useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { invalidateDocumentRelated, useCmsClient } from '@cms/api';
import { randomUUID } from 'expo-crypto';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '@/lib/env';
import type { UploadQueue } from '@/uploadQueue/queue';
import { createAppUploadQueue } from '@/uploadQueue/rn';
import type { EnqueueInput, UploadJob } from '@/uploadQueue/types';

interface UploadQueueContextValue {
  jobs: readonly UploadJob[];
  enqueue: (input: EnqueueInput) => Promise<UploadJob>;
  retry: (id: string) => Promise<void>;
  retryAllFailed: () => Promise<void>;
  remove: (id: string) => Promise<void>;
}

const Ctx = createContext<UploadQueueContextValue | null>(null);

/**
 * Owns the single app-wide upload queue. Started when the user is signed in (`enabled`);
 * processes on start, on enqueue and on NetInfo reconnect.
 */
export function UploadQueueProvider({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const client = useCmsClient();
  const qc = useQueryClient();
  const [queue] = useState<UploadQueue>(() =>
    createAppUploadQueue(
      client,
      { url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY },
      {
        newId: () => randomUUID(),
        onJobSucceeded: (job) => {
          void invalidateDocumentRelated(qc, job.caseId);
        },
      },
    ),
  );
  const [jobs, setJobs] = useState<readonly UploadJob[]>([]);

  useEffect(() => queue.subscribe(setJobs), [queue]);

  useEffect(() => {
    if (!enabled) return;
    void queue.start();
    return () => queue.stop();
  }, [enabled, queue]);

  const value = useMemo<UploadQueueContextValue>(
    () => ({
      jobs,
      enqueue: (input) => queue.enqueue(input),
      retry: (id) => queue.retry(id),
      retryAllFailed: () => queue.retryAllFailed(),
      remove: (id) => queue.remove(id),
    }),
    [jobs, queue],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useUploadQueue(): UploadQueueContextValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useUploadQueue must be used inside <UploadQueueProvider>');
  return v;
}

export function useCaseUploads(caseId: string | undefined): readonly UploadJob[] {
  const { jobs } = useUploadQueue();
  return useMemo(() => jobs.filter((j) => j.caseId === caseId), [jobs, caseId]);
}
