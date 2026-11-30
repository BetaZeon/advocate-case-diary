'use client';
import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Activity, ArrowLeft, FileText, Info, Pencil, Route } from 'lucide-react';
import { ACTION_LABELS, LABELS, availableActions, formatDateTime, type CaseAction } from '@cms/shared';
import { useCase } from '@cms/api';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ErrorState, LoadingBlock } from '@/components/app/states';
import { JawabdawaBadge, LifecycleBadge, RegistrationBadge, VakalatnamaBadge } from '@/components/app/status-badges';
import { ActionDialog } from '@/components/app/action-dialog';
import { CaseOverview, CaseTracking } from '@/components/app/case-overview';
import { CaseDocuments } from '@/components/app/case-documents';
import { CaseActivityTimeline } from '@/components/app/case-activity';
import { EmptyState } from '@/components/app/states';
import { caseEditHref, caseHref, type CaseTab } from '@/lib/routes';

const TABS = ['overview', 'tracking', 'documents', 'activity'] as const;
const DESTRUCTIVE = new Set<CaseAction>(['archive_case', 'close_case', 'assign_to_other_advocate']);

function CaseDetailInner({ id }: { id: string }) {
  const router = useRouter();
  const sp = useSearchParams();
  const tabParam = sp.get('tab');
  const tab = (TABS as readonly string[]).includes(tabParam ?? '') ? (tabParam as (typeof TABS)[number]) : 'overview';
  const q = useCase(id);
  const [action, setAction] = useState<CaseAction | null>(null);

  if (q.isLoading) return <LoadingBlock rows={10} />;
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const c = q.data;
  const snapshot = {
    lifecycle: c.lifecycle,
    previous_lifecycle: c.previous_lifecycle,
    vakalatnama_status: c.vakalatnama.status,
    jawabdawa_stage: c.jawabdawa.stage,
    registration_status: c.registration.status,
  };
  const actions = availableActions(snapshot);
  const caseLabel = `${c.case_code} – ${c.case_title}`;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Button variant="link" className="h-auto p-0 text-sm" onClick={() => router.back()}>
          <ArrowLeft /> Back
        </Button>
      </div>
      <Card>
        <CardContent className="flex flex-col gap-4 p-4 sm:p-5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
            <div className="min-w-0">
              <p className="font-mono text-sm font-semibold text-primary" data-testid="case-code">
                {c.case_code}
              </p>
              <h1 className="mt-0.5 text-xl font-semibold text-foreground sm:text-2xl">{c.case_title}</h1>
              <p className="mt-1 text-sm text-muted-foreground">
                {c.company.name}
                {c.case_number ? ` · Case No. ${c.case_number}` : ''} · Last updated {formatDateTime(c.updated_at)}
              </p>
            </div>
            <Button asChild variant="outline" size="sm">
              <Link href={caseEditHref(c.id)}>
                <Pencil /> Edit case
              </Link>
            </Button>
          </div>
          <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm" aria-label="Status">
            <div className="flex items-center gap-2">
              <dt className="text-muted-foreground">Status</dt>
              <dd data-testid="lifecycle">
                <LifecycleBadge value={c.lifecycle} />
              </dd>
            </div>
            <div className="flex items-center gap-2">
              <dt className="text-muted-foreground">Vakalatnama</dt>
              <dd data-testid="vakalatnama-status">
                <VakalatnamaBadge value={c.vakalatnama.status} />
              </dd>
            </div>
            <div className="flex items-center gap-2">
              <dt className="text-muted-foreground">Jawabdawa</dt>
              <dd data-testid="jawabdawa-stage">
                <JawabdawaBadge value={c.jawabdawa.stage} />
              </dd>
            </div>
            <div className="flex items-center gap-2">
              <dt className="text-muted-foreground">Registration</dt>
              <dd data-testid="registration-status">
                <RegistrationBadge value={c.registration.status} />
              </dd>
            </div>
            {c.archive_reason ? (
              <div className="flex items-center gap-2">
                <dt className="text-muted-foreground">Archive reason</dt>
                <dd>{LABELS.archiveReason[c.archive_reason]}</dd>
              </div>
            ) : null}
            {c.close_reason ? (
              <div className="flex items-center gap-2">
                <dt className="text-muted-foreground">Close reason</dt>
                <dd>{LABELS.closeReason[c.close_reason]}</dd>
              </div>
            ) : null}
          </dl>
          {actions.length > 0 ? (
            <div className="flex flex-wrap gap-2 border-t pt-4" role="group" aria-label="Case actions">
              {actions.map((a) => (
                <Button key={a} size="sm" variant={DESTRUCTIVE.has(a) ? 'outline' : 'default'} onClick={() => setAction(a)}>
                  {ACTION_LABELS[a]}
                </Button>
              ))}
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Tabs value={tab} onValueChange={(v) => router.replace(caseHref(id, v as CaseTab), { scroll: false })}>
        <TabsList>
          <TabsTrigger value="overview">
            <Info className="size-4" /> Overview
          </TabsTrigger>
          <TabsTrigger value="tracking">
            <Route className="size-4" /> Tracking
          </TabsTrigger>
          <TabsTrigger value="documents">
            <FileText className="size-4" /> Documents
          </TabsTrigger>
          <TabsTrigger value="activity">
            <Activity className="size-4" /> Activity
          </TabsTrigger>
        </TabsList>
        <TabsContent value="overview">
          <CaseOverview c={c} />
        </TabsContent>
        <TabsContent value="tracking">
          <CaseTracking c={c} />
        </TabsContent>
        <TabsContent value="documents">
          <CaseDocuments caseId={c.id} />
        </TabsContent>
        <TabsContent value="activity">
          <CaseActivityTimeline caseId={c.id} />
        </TabsContent>
      </Tabs>

      <ActionDialog caseId={c.id} caseLabel={caseLabel} action={action} open={action !== null} onOpenChange={(o) => !o && setAction(null)} />
    </div>
  );
}

function CaseDetailFromQuery() {
  const id = useSearchParams().get('id');
  if (!id) return <EmptyState title="No case selected" description="Open a case from one of the lists." />;
  return <CaseDetailInner key={id} id={id} />;
}

/** /cases/view/?id=…&tab=… (static export: the case id is a query param). */
export default function CaseDetailPage() {
  return (
    <Suspense fallback={<LoadingBlock rows={10} />}>
      <CaseDetailFromQuery />
    </Suspense>
  );
}
