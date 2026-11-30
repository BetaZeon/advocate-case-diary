'use client';
import { Suspense, useMemo } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { formatDateTime } from '@cms/shared';
import { useCompany, useCompanyCaseCount } from '@cms/api';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { EmptyState, ErrorState, LoadingBlock, PageHeader } from '@/components/app/states';
import { CompanyActions } from '@/components/app/company-actions';
import { CaseTable } from '@/components/app/case-table';
import { EmailContactsSection } from '@/components/app/email-contacts';

function CompanyDetail({ id }: { id: string }) {
  const q = useCompany(id);
  const count = useCompanyCaseCount(id);
  const fixed = useMemo(() => ({ company_id: id }), [id]);
  if (q.isLoading) return <LoadingBlock rows={8} />;
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const c = q.data;
  const items: [string, string | null][] = [
    ['Contact person', c.contact_person],
    ['Contact number', c.contact_number],
    ['Email', c.email],
    ['Address', c.address],
    ['Office address', c.office_address],
    ['Remarks', c.remarks],
    ['Added', formatDateTime(c.created_at)],
  ];
  return (
    <div className="flex flex-col gap-5">
      <Link href="/companies/" className="inline-flex min-h-11 items-center gap-2 self-start text-base font-semibold text-primary hover:underline">
        <ArrowLeft className="size-5" aria-hidden /> Back to all companies
      </Link>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-3">
            {c.name}
            <Badge variant={c.status === 'active' ? 'success' : 'muted'}>{c.status === 'active' ? 'Active' : 'Inactive'}</Badge>
          </span>
        }
        description={
          count.data !== undefined
            ? `This company has given you ${count.data} case${count.data === 1 ? '' : 's'}. Their details and cases are below.`
            : 'The company’s details and its cases.'
        }
        actions={<CompanyActions company={c} afterDelete="/companies/" asButtons />}
      />
      <Card>
        <CardContent className="p-5">
          <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
            {items.map(([k, v]) => (
              <div key={k}>
                <dt className="text-sm font-semibold text-text-secondary">{k}</dt>
                <dd className="mt-0.5 whitespace-pre-wrap break-words text-base">{v || '—'}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
      <EmailContactsSection
        companyId={c.id}
        title="Email contacts"
        description="People at this company you email about pending signed Jawabdawa. “Put in by default” decides where they go in a new reminder."
      />
      <h2 className="text-xl font-bold">Cases from this company</h2>
      <Suspense fallback={<LoadingBlock rows={6} />}>
        <CaseTable queue="all" fixedFilters={fixed} emptyTitle="No cases for this company yet" />
      </Suspense>
    </div>
  );
}

function CompanyFromQuery() {
  const id = useSearchParams().get('id');
  if (!id) return <EmptyState title="No company selected" description="Open a company from the Companies page." />;
  return <CompanyDetail key={id} id={id} />;
}

/** /companies/view/?id=… */
export default function CompanyDetailPage() {
  return (
    <Suspense fallback={<LoadingBlock rows={8} />}>
      <CompanyFromQuery />
    </Suspense>
  );
}
