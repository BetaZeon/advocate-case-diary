'use client';
import { use } from 'react';
import { useCase } from '@cms/api';
import { CaseForm } from '@/components/app/case-form';
import { ErrorState, LoadingBlock, PageHeader } from '@/components/app/states';

export default function EditCasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const q = useCase(id);
  if (q.isLoading) return <LoadingBlock rows={10} />;
  if (q.isError || !q.data) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  return (
    <>
      <PageHeader title={`Edit ${q.data.case_code}`} description={q.data.case_title} />
      <CaseForm key={q.data.updated_at} existing={q.data} />
    </>
  );
}
