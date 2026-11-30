'use client';
import Link from 'next/link';
import { AlertTriangle, Building2, CheckCircle2, ChevronRight, FileText, Mail, Users } from 'lucide-react';
import { formatDate, type JawabdawaPendingCompany } from '@cms/shared';
import { useJawabdawaPendingByCompany } from '@cms/api';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, ErrorState, LoadingBlock, PageHeader } from '@/components/app/states';
import { companyHref, emailComposeHref, queueHref } from '@/lib/routes';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function CompanyRow({ c }: { c: JawabdawaPendingCompany }) {
  return (
    <li data-company-id={c.company_id} data-company-name={c.company_name} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:gap-4">
      <span className="hidden size-12 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary sm:flex" aria-hidden>
        <Building2 className="size-6" />
      </span>
      <div className="min-w-0 flex-1">
        <Link href={companyHref(c.company_id)} className="text-lg font-semibold leading-snug text-foreground hover:text-primary hover:underline">
          {c.company_name}
        </Link>
        <p className="text-base tabular-nums text-text-secondary">
          {plural(c.case_count, 'case')} waiting · oldest {plural(c.oldest_days_pending, 'day')}
        </p>
        <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
          {c.last_reminder_at ? (
            <>
              <CheckCircle2 className="size-4 text-success" aria-hidden /> Last reminder {formatDate(c.last_reminder_at)}
            </>
          ) : (
            <>
              <Mail className="size-4" aria-hidden /> No reminder sent yet
            </>
          )}
        </p>
        {c.contact_count === 0 ? (
          <p className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-warning" data-testid="no-contacts">
            <AlertTriangle className="size-4" aria-hidden /> No email address saved for this company — you can type one when writing.
          </p>
        ) : null}
      </div>
      <Button asChild size="lg" className="shrink-0">
        <Link href={emailComposeHref(c.company_id)} aria-label={`Write reminder to ${c.company_name}`}>
          <Mail /> Write reminder
        </Link>
      </Button>
    </li>
  );
}

/** /email/ — companies with Jawabdawa Pending cases, one reminder email per company. */
export default function EmailRemindersPage() {
  const q = useJawabdawaPendingByCompany();
  const rows = q.data ?? [];
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Signed WS reminders"
        description="Remind insurance companies about Jawabdawa you sent for signature. One email per company lists all its waiting cases."
        actions={
          <>
            <Button asChild variant="outline">
              <Link href="/email/contacts/">
                <Users /> My contacts
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/email/templates/">
                <FileText /> Email templates
              </Link>
            </Button>
          </>
        }
      />
      <Card>
        {q.isLoading ? (
          <LoadingBlock rows={4} />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState
            title="No signed copies are awaited"
            description="When you mark a Jawabdawa as sent to the company, the company shows up here."
            action={
              <Button asChild variant="outline">
                <Link href={queueHref('jawabdawa_pending')}>
                  Open Jawabdawa Pending <ChevronRight />
                </Link>
              </Button>
            }
          />
        ) : (
          <ul className="divide-y" aria-label="Companies waiting for signed Jawabdawa">
            {rows.map((c) => (
              <CompanyRow key={c.company_id} c={c} />
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
