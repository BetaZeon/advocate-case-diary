'use client';
import Link from 'next/link';
import { AlertTriangle } from 'lucide-react';
import { QUEUE_LABELS, formatDate, type CaseListItem, type QueueKey } from '@cms/shared';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { RowActions } from './case-actions';
import { caseHref, queueHref } from '@/lib/routes';

export function OverdueTable({ rows }: { rows: (CaseListItem & { queue: QueueKey })[] }) {
  return (
    <Table aria-label="Overdue cases">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead>Case</TableHead>
          <TableHead>Company</TableHead>
          <TableHead>Pending in</TableHead>
          <TableHead>Appointment</TableHead>
          <TableHead>Days pending</TableHead>
          <TableHead>
            <span className="sr-only">Action</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={`${r.id}-${r.queue}`} className="bg-danger-soft/50" data-case-code={r.case_code}>
            <TableCell>
              <Link href={caseHref(r.id)} className="font-mono text-base font-semibold text-primary hover:underline">
                {r.case_code}
              </Link>
              <span className="block max-w-72 text-base">{r.case_title}</span>
            </TableCell>
            <TableCell className="max-w-40 truncate">{r.company_name}</TableCell>
            <TableCell>
              <Link href={queueHref(r.queue)} className="hover:underline">
                <Badge variant="warning">{QUEUE_LABELS[r.queue]}</Badge>
              </Link>
            </TableCell>
            <TableCell className="whitespace-nowrap">{formatDate(r.appointment_date)}</TableCell>
            <TableCell>
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap font-semibold tabular-nums text-danger">
                <AlertTriangle className="size-5 shrink-0" aria-hidden />
                {r.days_pending == null ? 'Overdue' : `Overdue ${r.days_pending} day${r.days_pending === 1 ? '' : 's'}`}
              </span>
            </TableCell>
            <TableCell>
              <RowActions caseId={r.id} caseLabel={`${r.case_code} – ${r.case_title}`} snapshot={r} queue={r.queue} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
