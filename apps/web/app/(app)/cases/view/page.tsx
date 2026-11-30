'use client';
import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, ChevronDown, Clock, FileText, History, Info, Mail, Pencil } from 'lucide-react';
import { ACTION_LABELS, LABELS, availableActions, formatDateTime, type CaseAction } from '@cms/shared';
import type { CaseDetail } from '@cms/api';
import { useCase } from '@cms/api';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ErrorState, LoadingBlock } from '@/components/app/states';
import { JawabdawaBadge, LifecycleBadge, RegistrationBadge, VakalatnamaBadge } from '@/components/app/status-badges';
import { ActionDialog } from '@/components/app/action-dialog';
import { CaseOverview } from '@/components/app/case-overview';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useClientValue } from '@/lib/use-client-value';
import { CaseDocuments } from '@/components/app/case-documents';
import { CaseActivityTimeline } from '@/components/app/case-activity';
import { EmptyState } from '@/components/app/states';
import { caseEditHref, caseHref, emailComposeHref, type CaseTab } from '@/lib/routes';

const TABS = ['overview', 'documents', 'activity'] as const;
/** Less common / hard-to-undo actions live under "More options". */
const MORE = new Set<CaseAction>(['archive_case', 'close_case', 'assign_to_other_advocate']);
/** Which action is "the next step" when several are allowed (first match wins). */
const NEXT_STEP_ORDER: CaseAction[] = [
  'mark_registration_received',
  'transfer_to_allocated',
  'send_for_registration',
  'mark_vakalatnama_received',
  'mark_jawabdawa_received',
  'mark_jawabdawa_sent',
  'mark_jawabdawa_prepared',
  'restore_case',
];
const BUTTON_LABELS: Partial<Record<CaseAction, string>> = {
  mark_vakalatnama_received: 'Mark Vakalatnama received',
  mark_jawabdawa_prepared: 'Mark Jawabdawa prepared',
  mark_jawabdawa_sent: 'Mark Jawabdawa sent to company',
  mark_jawabdawa_received: 'Mark signed Jawabdawa received',
  mark_registration_received: 'Mark registered case received',
};

const DAY_MS = 86_400_000;
function daysSince(iso: string | null | undefined, now: number): number | null {
  if (!iso || !now) return null;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  return Math.max(0, Math.floor((now - t) / DAY_MS));
}
const forDays = (d: number | null) => (d === null ? '' : ` — ${d} ${d === 1 ? 'day' : 'days'}`);

/** The case's current stage in plain words (MASTER.md: never leave the user unsure what to do next). */
function stageText(c: CaseDetail, now: number): { title: string; lines: string[] } {
  if (c.lifecycle === 'archived') {
    return { title: 'This case is archived', lines: [c.archive_reason ? `Reason: ${LABELS.archiveReason[c.archive_reason]}` : 'It no longer appears in your working lists.'] };
  }
  if (c.lifecycle === 'closed') {
    return { title: 'This case is closed', lines: [c.close_reason ? `Reason: ${LABELS.closeReason[c.close_reason]}` : 'It no longer appears in your working lists.'] };
  }
  const r = c.registration;
  if (c.lifecycle === 'registration_pending') {
    if (r.status === 'received_awaiting_decision')
      return { title: 'Registered case received — decide what happens next', lines: ['Move it to My Allocated Cases, or record that it was given to another advocate.'] };
    if (r.status === 'sent') return { title: `Waiting for the company to register the case${forDays(daysSince(r.sent_at, now))}`, lines: [] };
    return { title: 'Ready to send to the company for registration', lines: [] };
  }
  const lines: string[] = [];
  const v = c.vakalatnama;
  const j = c.jawabdawa;
  if (v.status === 'pending_receipt') lines.push(`Waiting for the signed Vakalatnama${forDays(daysSince(c.appointment_date, now))}`);
  if (j.stage === 'pending_preparation') lines.push('Jawabdawa still to be prepared');
  else if (j.stage === 'prepared') lines.push('Jawabdawa is ready — send it to the company for signature');
  else if (j.stage === 'sent_to_company') lines.push(`Waiting for the signed Jawabdawa from the company${forDays(daysSince(j.sent_at, now))}`);
  if (lines.length === 0) return { title: 'All paperwork received', lines: ['Vakalatnama and signed Jawabdawa are both in.'] };
  return { title: lines[0]!, lines: lines.slice(1) };
}

function CaseDetailInner({ id }: { id: string }) {
  const router = useRouter();
  const sp = useSearchParams();
  const tabParam = sp.get('tab');
  const tab = (TABS as readonly string[]).includes(tabParam ?? '') ? (tabParam as (typeof TABS)[number]) : 'overview';
  const q = useCase(id);
  const [action, setAction] = useState<CaseAction | null>(null);
  const now = useClientValue(() => Math.floor(Date.now() / 60_000) * 60_000, 0);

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

  const next = NEXT_STEP_ORDER.find((a) => actions.includes(a)) ?? null;
  const secondary = actions.filter((a) => a !== next && !MORE.has(a));
  const more = actions.filter((a) => MORE.has(a));
  const stage = stageText(c, now);
  const jawabdawaPending = c.lifecycle === 'allocated' && c.jawabdawa.stage === 'sent_to_company';

  return (
    <div className="flex flex-col gap-5">
      <div>
        <Button variant="ghost" className="-ml-3" onClick={() => router.back()}>
          <ArrowLeft /> Back
        </Button>
      </div>
      <Card>
        <CardContent className="flex flex-col gap-5 p-5 sm:p-6">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
            <div className="min-w-0">
              <h1 className="text-[1.75rem] font-bold leading-tight text-foreground">{c.case_title}</h1>
              <p className="mt-1 text-lg text-text-secondary">
                <span className="font-mono font-semibold text-primary" data-testid="case-code">
                  {c.case_code}
                </span>
                {' · '}
                {c.company.name}
                {c.case_number ? ` · Case No. ${c.case_number}` : ''}
              </p>
              <p className="mt-1 text-base text-foreground">
                <span className="font-semibold">{c.claimant_name || '—'}</span>
                <span className="text-muted-foreground"> vs </span>
                <span className="font-semibold">{c.opposite_party_name || '—'}</span>
              </p>
              <p className="mt-1 text-sm text-muted-foreground">Last updated {formatDateTime(c.updated_at)}</p>
            </div>
            <Button asChild variant="outline" className="shrink-0">
              <Link href={caseEditHref(c.id)}>
                <Pencil /> Edit case
              </Link>
            </Button>
          </div>

          <section className="rounded-xl bg-primary-soft p-4 sm:p-5" aria-label="Current stage">
            <p className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-primary">
              <Clock className="size-4" aria-hidden /> Current stage
            </p>
            <p className="mt-1 text-xl font-semibold text-foreground" data-testid="current-stage">
              {stage.title}
            </p>
            {stage.lines.map((l) => (
              <p key={l} className="mt-0.5 text-base text-text-secondary">
                {l}
              </p>
            ))}
          </section>

          <dl className="flex flex-wrap gap-x-6 gap-y-3 text-base" aria-label="Status">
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
          </dl>

          {actions.length > 0 || jawabdawaPending ? (
            <div className="flex flex-wrap items-center gap-3 border-t pt-5" role="group" aria-label="Case actions">
              {next ? (
                <Button size="lg" onClick={() => setAction(next)}>
                  {BUTTON_LABELS[next] ?? ACTION_LABELS[next]}
                </Button>
              ) : null}
              {secondary.map((a) => (
                <Button key={a} variant="outline" onClick={() => setAction(a)}>
                  {BUTTON_LABELS[a] ?? ACTION_LABELS[a]}
                </Button>
              ))}
              {jawabdawaPending ? (
                <Button asChild variant="outline">
                  <Link href={emailComposeHref(c.company.id, [c.id])}>
                    <Mail /> Email reminder for this case
                  </Link>
                </Button>
              ) : null}
              {more.length > 0 ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost">
                      More options <ChevronDown />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    {more.map((a) => (
                      <DropdownMenuItem key={a} onSelect={() => setAction(a)}>
                        {ACTION_LABELS[a]}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Tabs value={tab} onValueChange={(v) => router.replace(caseHref(id, v as CaseTab), { scroll: false })}>
        <TabsList>
          <TabsTrigger value="overview">
            <Info className="size-4" /> Overview
          </TabsTrigger>
          <TabsTrigger value="documents">
            <FileText className="size-4" /> Documents
          </TabsTrigger>
          <TabsTrigger value="activity">
            <History className="size-4" /> History
          </TabsTrigger>
        </TabsList>
        <TabsContent value="overview">
          <CaseOverview c={c} />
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
