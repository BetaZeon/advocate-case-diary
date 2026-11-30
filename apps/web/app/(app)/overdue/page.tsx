'use client';
import { useDashboard } from '@cms/api';
import { Card } from '@/components/ui/card';
import { EmptyState, ErrorState, LoadingBlock, PageHeader } from '@/components/app/states';
import { OverdueTable } from '@/components/app/overdue-table';

export default function OverduePage() {
  const q = useDashboard();
  return (
    <>
      <PageHeader
        title="Overdue Cases"
        description="Cases that have waited longer than your reminder limits. The longest-waiting cases are at the top, so start there."
      />
      <Card className="overflow-hidden">
        {q.isLoading ? (
          <LoadingBlock rows={6} />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        ) : !q.data || q.data.overdue.length === 0 ? (
          <EmptyState title="No overdue cases" description="Well done. Nothing has waited longer than your reminder limits." />
        ) : (
          <>
            <OverdueTable rows={q.data.overdue} />
            {q.data.counts.overdue > q.data.overdue.length ? (
              <p className="border-t px-5 py-4 text-base text-text-secondary">
                Showing {q.data.overdue.length} of {q.data.counts.overdue} overdue cases (the oldest first). Open each list under Work to do to see the rest.
              </p>
            ) : null}
          </>
        )}
      </Card>
    </>
  );
}
