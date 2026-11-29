'use client';
import Link from 'next/link';
import {
  AlarmClock,
  Archive,
  Bell,
  Briefcase,
  FileClock,
  FileSignature,
  FolderOpen,
  Gavel,
  Hourglass,
  Send,
  Stamp,
} from 'lucide-react';
import { formatDate, formatDateTime, type CaseListItem, type DashboardData } from '@cms/shared';
import { useDashboard } from '@cms/api';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState, PageHeader } from '@/components/app/states';
import { CompanyChart } from '@/components/app/company-chart';
import { OverdueTable } from '@/components/app/overdue-table';
import { LifecycleBadge } from '@/components/app/status-badges';
import { cn } from '@/lib/utils';
import { caseHref } from '@/lib/routes';

type CountKey = keyof DashboardData['counts'];
const CARDS: { key: CountKey; label: string; href: string; icon: React.ComponentType<{ className?: string }>; tone?: 'danger' | 'warning' }[] = [
  { key: 'total', label: 'Total Cases', href: '/cases/', icon: FolderOpen },
  { key: 'active', label: 'Active Cases', href: '/cases/?lifecycle=allocated,registration_pending', icon: Gavel },
  { key: 'my_allocated', label: 'My Allocated Cases', href: '/queues/my_allocated/', icon: Briefcase },
  { key: 'vakalatnama_pending', label: 'Vakalatnama Pending', href: '/queues/vakalatnama_pending/', icon: FileSignature, tone: 'warning' },
  { key: 'jawabdawa_to_send', label: 'Jawabdawa To Be Sent', href: '/queues/jawabdawa_to_send/', icon: Send, tone: 'warning' },
  { key: 'jawabdawa_pending', label: 'Jawabdawa Pending', href: '/queues/jawabdawa_pending/', icon: FileClock, tone: 'warning' },
  { key: 'registration_pending', label: 'Registration Pending', href: '/queues/registration_pending/', icon: Stamp },
  {
    key: 'registration_awaiting_decision',
    label: 'Received – Decision Pending',
    href: '/queues/registration_pending/?reg=received_awaiting_decision',
    icon: Hourglass,
    tone: 'warning',
  },
  { key: 'overdue', label: 'Overdue', href: '/overdue/', icon: AlarmClock, tone: 'danger' },
  { key: 'archived', label: 'Archived / Closed', href: '/queues/archived/', icon: Archive },
  { key: 'unread_notifications', label: 'Unread Notifications', href: '/notifications/', icon: Bell },
];

function CountCard({ card, value }: { card: (typeof CARDS)[number]; value: number }) {
  const Icon = card.icon;
  const hot = value > 0 && card.tone;
  return (
    <Link
      href={card.href}
      data-testid={`count-${card.key}`}
      className={cn(
        'group flex items-center gap-3 rounded-lg border bg-white p-4 shadow-sm transition hover:border-primary/40 hover:shadow-md focus-visible:outline-2 focus-visible:outline-ring',
        hot && card.tone === 'danger' && 'border-red-200 bg-red-50/50',
      )}
    >
      <span
        className={cn(
          'flex size-10 shrink-0 items-center justify-center rounded-md bg-primary-50 text-primary',
          hot && card.tone === 'warning' && 'bg-amber-50 text-amber-700',
          hot && card.tone === 'danger' && 'bg-red-100 text-red-700',
        )}
      >
        <Icon className="size-5" />
      </span>
      <span className="min-w-0">
        <span className="block text-2xl font-semibold tabular-nums text-slate-900" data-testid={`count-value-${card.key}`}>
          {value}
        </span>
        <span className="block text-xs font-medium leading-tight text-slate-600 group-hover:text-primary">{card.label}</span>
      </span>
    </Link>
  );
}

function CaseMiniList({ rows, dateKey }: { rows: CaseListItem[]; dateKey: 'created_at' | 'last_updated_at' }) {
  if (rows.length === 0) return <EmptyState title="Nothing yet" className="py-6" />;
  return (
    <ul className="divide-y">
      {rows.map((r) => (
        <li key={r.id} className="flex items-start justify-between gap-3 py-2">
          <div className="min-w-0">
            <Link href={caseHref(r.id)} className="block truncate text-sm font-medium text-slate-900 hover:text-primary hover:underline">
              {r.case_title}
            </Link>
            <span className="text-xs text-muted-foreground">
              <span className="font-mono">{r.case_code}</span> · {r.company_name}
            </span>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <LifecycleBadge value={r.lifecycle} />
            <span className="text-[11px] text-muted-foreground">{dateKey === 'created_at' ? formatDate(r.created_at) : formatDateTime(r.last_updated_at)}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}

export default function DashboardPage() {
  const q = useDashboard({ refetchInterval: 60_000 });

  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const d = q.data;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Dashboard" description="Live overview of your cases. Click any figure to open the list." />
      <section aria-label="Case counts" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
        {d
          ? CARDS.map((c) => <CountCard key={c.key} card={c} value={d.counts[c.key]} />)
          : CARDS.map((c) => <Skeleton key={c.key} className="h-[74px]" />)}
      </section>

      <Card id="overdue">
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle>Overdue cases</CardTitle>
          {d && d.counts.overdue > 0 ? (
            <Link href="/overdue/" className="text-sm text-primary hover:underline">
              View all
            </Link>
          ) : null}
        </CardHeader>
        <CardContent className="p-0">
          {!d ? (
            <div className="p-4">
              <Skeleton className="h-24" />
            </div>
          ) : d.overdue.length === 0 ? (
            <EmptyState title="No overdue cases" description="Everything is within the reminder thresholds." className="py-6" />
          ) : (
            <OverdueTable rows={d.overdue.slice(0, 8)} />
          )}
        </CardContent>
      </Card>

      <div className="grid gap-5 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>Recently added</CardTitle>
          </CardHeader>
          <CardContent>{d ? <CaseMiniList rows={d.recent_added} dateKey="created_at" /> : <Skeleton className="h-40" />}</CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Recently updated</CardTitle>
          </CardHeader>
          <CardContent>{d ? <CaseMiniList rows={d.recent_updated} dateKey="last_updated_at" /> : <Skeleton className="h-40" />}</CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Recently received documents</CardTitle>
          </CardHeader>
          <CardContent>
            {!d ? (
              <Skeleton className="h-40" />
            ) : d.recent_documents.length === 0 ? (
              <EmptyState title="No documents yet" className="py-6" />
            ) : (
              <ul className="divide-y">
                {d.recent_documents.map((doc) => (
                  <li key={doc.id} className="py-2">
                    <Link href={caseHref(doc.case_id, 'documents')} className="block truncate text-sm font-medium hover:text-primary hover:underline">
                      {doc.file_name}
                    </Link>
                    <span className="text-xs text-muted-foreground">
                      <span className="font-mono">{doc.case_code}</span> · {doc.category_name} · {formatDateTime(doc.uploaded_at)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Company-wise distribution</CardTitle>
        </CardHeader>
        <CardContent>
          {!d ? (
            <Skeleton className="h-60" />
          ) : d.company_distribution.length === 0 ? (
            <EmptyState title="No companies yet" className="py-6" />
          ) : (
            <CompanyChart data={d.company_distribution} />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
