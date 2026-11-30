'use client';
import { formatDateTime, type ActivityEvent } from '@cms/shared';
import { useCaseActivity } from '@cms/api';
import { Card, CardContent } from '@/components/ui/card';
import { EmptyState, ErrorState, LoadingBlock } from './states';
import { cn } from '@/lib/utils';

const EVENT_COLOR: Partial<Record<ActivityEvent, string>> = {
  case_created: 'bg-primary',
  case_archived: 'bg-slate-500',
  case_closed: 'bg-slate-500',
  assigned_to_other_advocate: 'bg-slate-500',
  case_restored: 'bg-amber-500',
  document_deleted: 'bg-red-500',
  vakalatnama_received: 'bg-green-600',
  jawabdawa_received: 'bg-green-600',
  registration_received: 'bg-green-600',
  transferred_to_allocated: 'bg-green-600',
};

const META_LABELS: Record<string, string> = {
  courier_name: 'Courier',
  courier_ref: 'Courier ref.',
  remarks: 'Remarks',
  reason: 'Reason',
  note: 'Note',
  file_name: 'File',
  category: 'Category',
};

export function CaseActivityTimeline({ caseId }: { caseId: string }) {
  const q = useCaseActivity(caseId);
  if (q.isLoading) return <LoadingBlock rows={6} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const rows = q.data ?? [];
  if (rows.length === 0) return <EmptyState title="No history recorded yet" />;
  // API returns newest first; BRD §14 wants chronological order.
  const chronological = [...rows].reverse();
  return (
    <Card>
      <CardContent className="p-5 sm:p-6">
        <ol className="relative ml-2 border-l-2 border-border" aria-label="Case activity timeline">
          {chronological.map((a) => {
            const meta = Object.entries(a.metadata ?? {}).filter(
              ([k, v]) => META_LABELS[k] && v !== null && v !== '' && (typeof v === 'string' || typeof v === 'number'),
            );
            return (
              <li key={a.id} className="mb-6 ml-6 last:mb-0">
                <span className={cn('absolute -left-[8px] mt-1.5 size-3.5 rounded-full ring-4 ring-white', EVENT_COLOR[a.event_type] ?? 'bg-blue-500')} aria-hidden />
                <time className="text-sm text-muted-foreground" dateTime={a.occurred_at}>
                  {formatDateTime(a.occurred_at)}
                </time>
                <p className="text-lg font-semibold leading-snug text-foreground">{a.description}</p>
                {meta.length > 0 ? (
                  <p className="mt-0.5 text-base text-text-secondary">
                    {meta.map(([k, v]) => `${META_LABELS[k]}: ${String(v)}`).join(' · ')}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ol>
      </CardContent>
    </Card>
  );
}
