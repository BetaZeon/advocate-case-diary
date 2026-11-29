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
        description="Cases pending longer than your reminder thresholds (Settings), most days pending first. Shows up to the 20 oldest."
      />
      <Card className="overflow-hidden">
        {q.isLoading ? (
          <LoadingBlock rows={6} />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        ) : !q.data || q.data.overdue.length === 0 ? (
          <EmptyState title="No overdue cases" />
        ) : (
          <>
            <OverdueTable rows={q.data.overdue} />
            {q.data.counts.overdue > q.data.overdue.length ? (
              <p className="border-t px-3 py-2 text-sm text-muted-foreground">
                Showing {q.data.overdue.length} of {q.data.counts.overdue} overdue items. Open the individual queues to see all.
              </p>
            ) : null}
          </>
        )}
      </Card>
    </>
  );
}
