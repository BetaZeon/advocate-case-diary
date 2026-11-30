'use client';
import Link from 'next/link';
import { AlertTriangle, Archive, Briefcase, ChevronRight, FileClock, FileSignature, FolderOpen, Plus, Send, Stamp } from 'lucide-react';
import { QUEUE_DESCRIPTIONS, QUEUE_LABELS, formatDateTime, type CaseListItem, type QueueKey } from '@cms/shared';
import { useDashboard, useProfile } from '@cms/api';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState } from '@/components/app/states';
import { CompanyChart } from '@/components/app/company-chart';
import { LifecycleBadge } from '@/components/app/status-badges';
import { caseHref, queueHref } from '@/lib/routes';
import { useClientValue } from '@/lib/use-client-value';

const WORK: { key: QueueKey; icon: React.ComponentType<{ className?: string }> }[] = [
  { key: 'my_allocated', icon: Briefcase },
  { key: 'vakalatnama_pending', icon: FileSignature },
  { key: 'jawabdawa_to_send', icon: Send },
  { key: 'jawabdawa_pending', icon: FileClock },
  { key: 'registration_pending', icon: Stamp },
  { key: 'archived', icon: Archive },
];

function greeting(h: number) {
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

function WorkRow({ q, value, extra }: { q: (typeof WORK)[number]; value: number | undefined; extra?: string }) {
  const Icon = q.icon;
  return (
    <li>
      <Link
        href={queueHref(q.key)}
        data-testid={`count-${q.key}`}
        className="group flex min-h-[4.5rem] items-center gap-4 px-5 py-3 transition-colors hover:bg-primary-soft"
      >
        <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary">
          <Icon className="size-6" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-lg font-semibold leading-snug text-foreground group-hover:text-primary">{QUEUE_LABELS[q.key]}</span>
          <span className="block text-base text-muted-foreground">{QUEUE_DESCRIPTIONS[q.key]}</span>
          {extra ? <span className="mt-0.5 block text-sm font-semibold text-warning">{extra}</span> : null}
        </span>
        {value === undefined ? (
          <Skeleton className="h-9 w-12" />
        ) : (
          <span className="text-3xl font-bold tabular-nums text-foreground" data-testid={`count-value-${q.key}`}>
            {value}
          </span>
        )}
        <ChevronRight className="size-6 shrink-0 text-muted-foreground" aria-hidden />
      </Link>
    </li>
  );
}

function RecentList({ rows }: { rows: CaseListItem[] }) {
  if (rows.length === 0) return <EmptyState title="Nothing yet" description="Cases you change will show up here." className="py-6" />;
  return (
    <ul className="divide-y">
      {rows.slice(0, 5).map((r) => (
        <li key={r.id} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 py-3">
          <div className="min-w-0 flex-1">
            <Link href={caseHref(r.id)} className="block text-base font-semibold text-foreground hover:text-primary hover:underline">
              {r.case_title}
            </Link>
            <span className="text-sm text-muted-foreground">
              {r.case_code} · {r.company_name} · {formatDateTime(r.last_updated_at)}
            </span>
          </div>
          <LifecycleBadge value={r.lifecycle} />
        </li>
      ))}
    </ul>
  );
}

export default function DashboardPage() {
  const q = useDashboard({ refetchInterval: 60_000 });
  const profile = useProfile();
  const hour = useClientValue(() => new Date().getHours(), 9);
  const today = useClientValue(
    () => new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
    '',
  );

  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const d = q.data;
  const name = profile.data?.full_name?.trim();
  const overdue = d?.counts.overdue ?? 0;

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="text-3xl font-bold tracking-tight text-foreground">
          {greeting(hour)}
          {name ? `, ${name}` : ''}
        </h1>
        <p className="text-lg text-text-secondary">{today || ' '}</p>
      </header>

      {overdue > 0 ? (
        <section
          aria-label="Overdue cases"
          className="flex flex-col gap-4 rounded-xl border-2 border-red-300 bg-danger-soft p-5 sm:flex-row sm:items-center"
        >
          <AlertTriangle className="size-10 shrink-0 text-danger" aria-hidden />
          <div className="flex-1">
            <p className="text-xl font-bold text-red-900">
              {overdue} {overdue === 1 ? 'case is' : 'cases are'} overdue
            </p>
            <p className="text-base text-red-900">They have waited longer than your reminder limits. Please look at them first.</p>
          </div>
          <Button asChild variant="destructive" size="lg">
            <Link href="/overdue/">See overdue cases</Link>
          </Button>
        </section>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-5">
        <div className="flex flex-col gap-4 xl:col-span-3">
          <Card>
            <CardHeader className="flex-row flex-wrap items-baseline justify-between gap-2">
              <CardTitle>Work to do</CardTitle>
              <Link href="/cases/" data-testid="count-total" className="text-base font-semibold text-primary underline-offset-4 hover:underline">
                All cases: <span data-testid="count-value-total">{d ? d.counts.total : '…'}</span>
              </Link>
            </CardHeader>
            <ul className="divide-y border-t" aria-label="Work to do">
              {WORK.map((w) => (
                <WorkRow
                  key={w.key}
                  q={w}
                  value={d?.counts[w.key]}
                  extra={
                    w.key === 'registration_pending' && d && d.counts.registration_awaiting_decision > 0
                      ? `${d.counts.registration_awaiting_decision} waiting for your decision`
                      : undefined
                  }
                />
              ))}
            </ul>
          </Card>
          <Button asChild size="lg" className="w-full">
            <Link href="/cases/new/">
              <Plus /> Add new case
            </Link>
          </Button>
        </div>

        <Card className="xl:col-span-2">
          <CardHeader>
            <CardTitle>Recently updated</CardTitle>
          </CardHeader>
          <CardContent>{d ? <RecentList rows={d.recent_updated} /> : <Skeleton className="h-60" />}</CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Cases by company</CardTitle>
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
                  <li key={doc.id} className="py-3">
                    <Link href={caseHref(doc.case_id, 'documents')} className="flex items-center gap-2 break-all text-base font-semibold hover:text-primary hover:underline">
                      <FolderOpen className="size-5 shrink-0 text-muted-foreground" aria-hidden />
                      {doc.file_name}
                    </Link>
                    <span className="text-sm text-muted-foreground">
                      {doc.case_code} · {doc.category_name} · {formatDateTime(doc.uploaded_at)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
