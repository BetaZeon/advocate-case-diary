import type { ReactNode } from 'react';
import Link from 'next/link';
import { LABELS, formatDate, formatDateTime, formatINR } from '@cms/shared';
import type { CaseDetail } from '@cms/api';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { JawabdawaBadge, RegistrationBadge, VakalatnamaBadge } from './status-badges';
import { companyHref } from '@/lib/routes';

function DL({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
      {items.map(([k, v]) => (
        <div key={k} className="min-w-0">
          <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{k}</dt>
          <dd className="mt-0.5 break-words text-sm text-slate-900">{v === null || v === undefined || v === '' ? '—' : v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function CaseOverview({ c }: { c: CaseDetail }) {
  return (
    <div className="flex flex-col gap-4">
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
            <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Description</h3>
            <p className="mt-1 whitespace-pre-wrap text-sm">{c.description || '—'}</p>
          </div>
          <div>
            <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Remarks</h3>
            <p className="mt-1 whitespace-pre-wrap text-sm">{c.remarks || '—'}</p>
          </div>
          {c.status_note ? (
            <div>
              <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Status note</h3>
              <p className="mt-1 whitespace-pre-wrap text-sm">{c.status_note}</p>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}

export function CaseTracking({ c }: { c: CaseDetail }) {
  const v = c.vakalatnama;
  const j = c.jawabdawa;
  const r = c.registration;
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle>Vakalatnama</CardTitle>
          <VakalatnamaBadge value={v.status} />
        </CardHeader>
        <CardContent>
          <DLList
            items={[
              ['Received on', formatDateTime(v.received_at)],
              ['Courier', v.courier_name],
              ['Courier ref.', v.courier_ref],
              ['Remarks', v.remarks],
              ['Last updated', formatDateTime(v.updated_at)],
            ]}
          />
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle>Jawabdawa</CardTitle>
          <JawabdawaBadge value={j.stage} />
        </CardHeader>
        <CardContent>
          <DLList
            items={[
              ['Prepared on', formatDateTime(j.prepared_at)],
              ['Sent to company on', formatDateTime(j.sent_at)],
              ['Sent via courier', j.sent_courier_name],
              ['Sent courier ref.', j.sent_courier_ref],
              ['Signed copy received on', formatDateTime(j.received_at)],
              ['Received via courier', j.received_courier_name],
              ['Received courier ref.', j.received_courier_ref],
              ['Remarks', j.remarks],
            ]}
          />
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle>Registration</CardTitle>
          <RegistrationBadge value={r.status} />
        </CardHeader>
        <CardContent>
          <DLList
            items={[
              ['Sent for registration on', formatDateTime(r.sent_at)],
              ['Registered case received on', formatDateTime(r.received_at)],
              ['Decision on', formatDateTime(r.decided_at)],
              ['Decision note', r.decision_note],
              ['Remarks', r.remarks],
            ]}
          />
        </CardContent>
      </Card>
    </div>
  );
}

function DLList({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="flex flex-col divide-y text-sm">
      {items.map(([k, val]) => (
        <div key={k} className="flex justify-between gap-3 py-1.5">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="text-right font-medium text-slate-800">{val === null || val === undefined || val === '' ? '—' : val}</dd>
        </div>
      ))}
    </dl>
  );
}
