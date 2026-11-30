'use client';
import { useState } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { ACTION_LABELS, availableActions, type CaseAction, type CaseStateSnapshot, type QueueKey } from '@cms/shared';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { ActionDialog } from './action-dialog';

/** Primary one-click actions per queue (in display order); only the ones currently allowed are shown. */
export const QUEUE_PRIMARY_ACTIONS: Record<QueueKey | 'all', CaseAction[]> = {
  vakalatnama_pending: ['mark_vakalatnama_received'],
  jawabdawa_to_send: ['mark_jawabdawa_sent', 'mark_jawabdawa_prepared'],
  jawabdawa_pending: ['mark_jawabdawa_received'],
  registration_pending: ['mark_registration_received', 'transfer_to_allocated', 'assign_to_other_advocate'],
  archived: ['restore_case'],
  my_allocated: [],
  all: [],
};

const SHORT_LABELS: Partial<Record<CaseAction, string>> = {
  mark_vakalatnama_received: 'Mark received',
  mark_jawabdawa_sent: 'Mark as sent',
  mark_jawabdawa_prepared: 'Mark prepared',
  mark_jawabdawa_received: 'Mark received',
  mark_registration_received: 'Mark received',
  transfer_to_allocated: 'Transfer',
  assign_to_other_advocate: 'Assigned to Another Advocate',
  restore_case: 'Restore',
};

export function RowActions({
  caseId,
  caseLabel,
  snapshot,
  queue,
}: {
  caseId: string;
  caseLabel: string;
  snapshot: CaseStateSnapshot;
  queue: QueueKey | 'all';
}) {
  const [action, setAction] = useState<CaseAction | null>(null);
  const allowed = availableActions(snapshot);
  const primary = QUEUE_PRIMARY_ACTIONS[queue].filter((a) => allowed.includes(a));
  const rest = allowed.filter((a) => !primary.includes(a));
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {primary.map((a, i) => (
        <Button
          key={a}
          size="sm"
          className="min-h-11"
          variant={i === 0 ? 'default' : 'outline'}
          onClick={() => setAction(a)}
          aria-label={`${SHORT_LABELS[a] ?? ACTION_LABELS[a]}: ${ACTION_LABELS[a]} – ${caseLabel}`}
        >
          {SHORT_LABELS[a] ?? ACTION_LABELS[a]}
        </Button>
      ))}
      {rest.length > 0 ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="ghost" className="min-h-11" aria-label={`More actions – ${caseLabel}`}>
              <MoreHorizontal /> More
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {rest.map((a) => (
              <DropdownMenuItem key={a} onSelect={() => setAction(a)}>
                {ACTION_LABELS[a]}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      <ActionDialog caseId={caseId} caseLabel={caseLabel} action={action} open={action !== null} onOpenChange={(o) => !o && setAction(null)} />
    </div>
  );
}
