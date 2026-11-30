'use client';
import { CaseForm } from '@/components/app/case-form';
import { PageHeader } from '@/components/app/states';

export default function NewCasePage() {
  return (
    <>
      <PageHeader title="Add new case" description="Fill in the details below. Fields marked (required) must be filled in." />
      <CaseForm />
    </>
  );
}
