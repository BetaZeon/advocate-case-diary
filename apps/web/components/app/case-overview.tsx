import type { ReactNode } from 'react';
import Link from 'next/link';
import { LABELS, formatDate, formatDateTime, formatINR } from '@cms/shared';
import type { CaseDetail } from '@cms/api';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { CheckCircle2, Circle, Clock, MinusCircle, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { companyHref } from '@/lib/routes';

function DL({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
      {items.map(([k, v]) => (
        <div key={k} className="min-w-0">
          <dt className="text-sm font-semibold text-muted-foreground">{k}</dt>
          <dd className="mt-0.5 break-words text-base text-foreground">{v === null || v === undefined || v === '' ? '—' : v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function CaseOverview({ c }: { c: CaseDetail }) {
  return (
    <div className="flex flex-col gap-4">
      <CaseTracking c={c} />
      <Card>
        <CardHeader>
          <CardTitle>Basic details</CardTitle>
        </CardHeader>
        <CardContent>
          <DL
            items={[
              ['Case ID', <span key="c" className="font-mono">{c.case_code}</span>],
              [
                'Company',
                <Link key="co" href={companyHref(c.company_id)} className="text-primary hover:underline">
                  {c.company.name}
                </Link>,
              ],
              ['Appointment date', formatDate(c.appointment_date)],
              ['Appointment ref. no.', c.appointment_ref_no],
              ['Case number', c.case_number],
              ['Case type', c.case_type],
              ['Case title', c.case_title],
              ['Court', c.court_name],
              ['District', c.district],
              ['State', c.state],
              ['Status', LABELS.lifecycle[c.lifecycle]],
              ['Created', formatDateTime(c.created_at)],
            ]}
          />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Insurance &amp; claim</CardTitle>
        </CardHeader>
        <CardContent>
          <DL
            items={[
              ['Claimant', c.claimant_name],
              ['Opposite party', c.opposite_party_name],
              ['Insurance company', c.insurance_company],
              ['Policy number', c.policy_number],
              ['Claim number', c.claim_number],
              ['Accident date', formatDate(c.accident_date)],
              ['Vehicle reg. no.', c.vehicle_reg_no],
              ['Claim amount', formatINR(c.claim_amount)],
            ]}
          />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Additional information</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <div>
            <h3 className="text-sm font-semibold text-muted-foreground">Description</h3>
            <p className="mt-1 whitespace-pre-wrap text-base">{c.description || '—'}</p>
          </div>
          <div>
            <h3 className="text-sm font-semibold text-muted-foreground">Remarks</h3>
            <p className="mt-1 whitespace-pre-wrap text-base">{c.remarks || '—'}</p>
          </div>
          {c.status_note ? (
            <div>
              <h3 className="text-sm font-semibold text-muted-foreground">Status note</h3>
              <p className="mt-1 whitespace-pre-wrap text-base">{c.status_note}</p>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}

type StepState = 'done' | 'waiting' | 'not_started' | 'skipped';

interface Step {
  key: string;
  title: string;
  state: StepState;
  word: string;
  date: string | null;
  details: [string, string | null][];
}

const STEP_ICON: Record<StepState, LucideIcon> = { done: CheckCircle2, waiting: Clock, not_started: Circle, skipped: MinusCircle };
const STEP_TONE: Record<StepState, string> = {
  done: 'bg-success-soft text-success',
  waiting: 'bg-warning-soft text-warning',
  not_started: 'bg-slate-100 text-text-secondary',
  skipped: 'bg-slate-100 text-text-secondary',
};

function buildSteps(c: CaseDetail): Step[] {
  const v = c.vakalatnama;
  const j = c.jawabdawa;
  const r = c.registration;
  const steps: Step[] = [];
  if (r.status !== 'not_sent') {
    steps.push({
      key: 'reg-sent',
      title: 'Sent to company for registration',
      state: 'done',
      word: 'Sent',
      date: r.sent_at,
      details: [],
    });
    steps.push({
      key: 'reg-received',
      title: 'Registered case received back',
      state: r.received_at ? 'done' : 'waiting',
      word: r.received_at ? 'Received' : 'Waiting',
      date: r.received_at,
      details: [['Remarks', r.remarks]],
    });
    if (r.received_at) {
      steps.push({
        key: 'reg-decision',
        title: 'Decision on the case',
        state: r.decided_at ? 'done' : 'waiting',
        word: r.decided_at ? LABELS.registration[r.status] : 'Decision needed',
        date: r.decided_at,
        details: [['Decision note', r.decision_note]],
      });
    }
  }
  steps.push({
    key: 'vak',
    title: 'Signed Vakalatnama received',
    state: v.status === 'received' ? 'done' : c.lifecycle === 'allocated' ? 'waiting' : 'not_started',
    word: v.status === 'received' ? 'Received' : c.lifecycle === 'allocated' ? 'Waiting' : 'Not started',
    date: v.received_at,
    details: [
      ['Courier', v.courier_name],
      ['Courier ref.', v.courier_ref],
      ['Remarks', v.remarks],
    ],
  });
  const jPrepared = j.stage !== 'pending_preparation';
  const jSent = j.stage === 'sent_to_company' || j.stage === 'signed_received';
  const jBack = j.stage === 'signed_received';
  const active = c.lifecycle === 'allocated';
  steps.push({
    key: 'jaw-prepared',
    title: 'Jawabdawa prepared',
    state: jPrepared ? 'done' : active ? 'waiting' : 'not_started',
    word: jPrepared ? 'Prepared' : active ? 'To do' : 'Not started',
    date: j.prepared_at,
    details: [],
  });
  steps.push({
    key: 'jaw-sent',
    title: 'Jawabdawa sent to company for signature',
    state: jSent ? 'done' : 'not_started',
    word: jSent ? 'Sent' : 'Not yet',
    date: j.sent_at,
    details: [
      ['Courier', j.sent_courier_name],
      ['Courier ref.', j.sent_courier_ref],
    ],
  });
  steps.push({
    key: 'jaw-received',
    title: 'Signed Jawabdawa received back',
    state: jBack ? 'done' : jSent ? 'waiting' : 'not_started',
    word: jBack ? 'Received' : jSent ? 'Waiting' : 'Not yet',
    date: j.received_at,
    details: [
      ['Courier', j.received_courier_name],
      ['Courier ref.', j.received_courier_ref],
      ['Remarks', j.remarks],
    ],
  });
  return steps;
}

/** Readable step list (replaces the old Tracking tab): icon + word status + date for every step. */
export function CaseTracking({ c }: { c: CaseDetail }) {
  const steps = buildSteps(c);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Progress of this case</CardTitle>
      </CardHeader>
      <CardContent>
        <ol className="flex flex-col divide-y" aria-label="Case progress steps">
          {steps.map((s) => {
            const Icon = STEP_ICON[s.state];
            const details = s.details.filter(([, val]) => val);
            return (
              <li key={s.key} className="flex min-h-[4.5rem] items-start gap-4 py-3">
                <span className={cn('flex size-11 shrink-0 items-center justify-center rounded-full', STEP_TONE[s.state])}>
                  <Icon className="size-6" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-lg font-semibold leading-snug text-foreground">{s.title}</p>
                  <p className="text-base text-text-secondary">
                    <span className="font-semibold">{s.word}</span>
                    {s.date ? <span className="tabular-nums"> · {formatDateTime(s.date)}</span> : null}
                  </p>
                  {details.length > 0 ? (
                    <p className="mt-0.5 text-base text-muted-foreground">{details.map(([k, val]) => `${k}: ${val}`).join(' · ')}</p>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
      </CardContent>
    </Card>
  );
}
