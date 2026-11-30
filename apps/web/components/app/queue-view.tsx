'use client';
import { Suspense } from 'react';
import { QUEUE_DESCRIPTIONS, QUEUE_LABELS, type QueueKey } from '@cms/shared';
import { CaseTable } from './case-table';
import { LoadingBlock, PageHeader } from './states';

/** Extra line under the shared description: how "days pending" is counted, and the empty-list message. */
const DESCRIPTIONS: Record<QueueKey, { note?: string; empty: string }> = {
  my_allocated: { empty: 'No allocated cases yet.' },
  vakalatnama_pending: { note: 'Days pending are counted from the appointment date.', empty: 'All Vakalatnamas have been received.' },
  jawabdawa_pending: { note: 'Days pending are counted from the date it was sent.', empty: 'No Jawabdawa is waiting for the company’s signature.' },
  jawabdawa_to_send: { note: 'Days pending are counted from the appointment date.', empty: 'Nothing to send. Every Jawabdawa has been sent.' },
  registration_pending: { empty: 'No cases are waiting for registration.' },
  archived: { note: 'You can restore any of them.', empty: 'No archived or closed cases.' },
};

export function QueueView({ queue }: { queue: QueueKey }) {
  return (
    <>
      <PageHeader title={QUEUE_LABELS[queue]} description={`${QUEUE_DESCRIPTIONS[queue]}.${DESCRIPTIONS[queue].note ? ` ${DESCRIPTIONS[queue].note}` : ''}`} />
      <Suspense fallback={<LoadingBlock rows={8} />}>
        <CaseTable key={queue} queue={queue} emptyTitle={DESCRIPTIONS[queue].empty} showLifecycleFilter={queue === 'archived'} />
      </Suspense>
    </>
  );
}
