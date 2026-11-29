'use client';
import { Suspense } from 'react';
import { QUEUE_LABELS, type QueueKey } from '@cms/shared';
import { CaseTable } from './case-table';
import { LoadingBlock, PageHeader } from './states';

const DESCRIPTIONS: Record<QueueKey, { description: string; empty: string }> = {
  my_allocated: { description: 'All active cases allocated to you.', empty: 'No allocated cases yet.' },
  vakalatnama_pending: {
    description: 'Allocated cases whose signed Vakalatnama has not yet been received. Days pending are counted from the appointment date.',
    empty: 'All Vakalatnamas have been received.',
  },
  jawabdawa_pending: {
    description: 'Jawabdawa sent to the company, awaiting the signed copy. Days pending are counted from the date sent.',
    empty: 'No Jawabdawa is awaiting the company’s signature.',
  },
  jawabdawa_to_send: {
    description: 'Jawabdawa still to be prepared or dispatched to the company. Days pending are counted from the appointment date.',
    empty: 'Nothing to send – every Jawabdawa has been dispatched.',
  },
  registration_pending: {
    description: 'Cases sent to the company for registration, and registered cases awaiting your decision.',
    empty: 'No cases are pending registration.',
  },
  archived: { description: 'Archived, closed and reassigned cases. They can be restored.', empty: 'No archived or closed cases.' },
};

export function QueueView({ queue }: { queue: QueueKey }) {
  return (
    <>
      <PageHeader title={QUEUE_LABELS[queue]} description={DESCRIPTIONS[queue].description} />
      <Suspense fallback={<LoadingBlock rows={8} />}>
        <CaseTable key={queue} queue={queue} emptyTitle={DESCRIPTIONS[queue].empty} showLifecycleFilter={queue === 'archived'} />
      </Suspense>
    </>
  );
}
