'use client';
import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { useCase } from '@cms/api';
import { CaseForm } from '@/components/app/case-form';
import { EmptyState, ErrorState, LoadingBlock, PageHeader } from '@/components/app/states';

function EditCase({ id }: { id: string }) {
  const q = useCase(id);
  if (q.isLoading) return <LoadingBlock rows={10} />;
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  return (
    <>
      <PageHeader title={`Edit ${q.data.case_code}`} description={`${q.data.case_title}. Change what you need below, then click Save case.`} />
      <CaseForm key={q.data.updated_at} existing={q.data} />
    </>
  );
}

function EditFromQuery() {
  const id = useSearchParams().get('id');
  if (!id) return <EmptyState title="No case selected" description="Open a case from one of the lists." />;
  return <EditCase key={id} id={id} />;
}

/** /cases/edit/?id=… */
export default function EditCasePage() {
  return (
    <Suspense fallback={<LoadingBlock rows={10} />}>
      <EditFromQuery />
    </Suspense>
  );
}
