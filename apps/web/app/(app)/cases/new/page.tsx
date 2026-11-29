'use client';
import { CaseForm } from '@/components/app/case-form';
import { PageHeader } from '@/components/app/states';

export default function NewCasePage() {
  return (
    <>
      <PageHeader title="New Case" description="Fields marked * are mandatory." />
      <CaseForm />
    </>
  );
}
