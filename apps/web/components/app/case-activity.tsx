'use client';
import { Mail } from 'lucide-react';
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
  // email_prepared: reference and recipients are already in the description
  subject: 'Subject',
  attachment_count: 'Attachments',
};

function metaValue(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'string' || typeof v === 'number') return String(v);
  if (Array.isArray(v)) {
    const parts = v.filter((x): x is string => typeof x === 'string' && x !== '');
    return parts.length > 0 ? parts.join(', ') : null;
  }
  return null;
}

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
            const meta = Object.entries(a.metadata ?? {}).flatMap(([k, v]) => {
              const value = META_LABELS[k] ? metaValue(v) : null;
              return value === null ? [] : [[k, value] as const];
            });
            const isEmail = a.event_type === 'email_prepared';
            return (
              <li key={a.id} className="mb-6 ml-6 last:mb-0" data-event={a.event_type}>
                {isEmail ? (
                  <span className="absolute -left-[15px] flex size-7 items-center justify-center rounded-full bg-primary text-white ring-4 ring-white" aria-hidden>
                    <Mail className="size-4" />
                  </span>
                ) : (
                  <span className={cn('absolute -left-[8px] mt-1.5 size-3.5 rounded-full ring-4 ring-white', EVENT_COLOR[a.event_type] ?? 'bg-blue-500')} aria-hidden />
                )}
                <time className="text-sm text-muted-foreground" dateTime={a.occurred_at}>
                  {formatDateTime(a.occurred_at)}
                </time>
                <p className="text-lg font-semibold leading-snug text-foreground">{a.description}</p>
                {meta.length > 0 ? (
                  <p className="mt-0.5 text-base text-text-secondary">
                    {meta.map(([k, v]) => `${META_LABELS[k]}: ${v}`).join(' · ')}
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
