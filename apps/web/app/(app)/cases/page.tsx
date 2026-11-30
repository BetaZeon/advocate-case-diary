'use client';
import { Suspense } from 'react';
import Link from 'next/link';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CaseTable } from '@/components/app/case-table';
import { LoadingBlock, PageHeader } from '@/components/app/states';

export default function AllCasesPage() {
  return (
    <>
      <PageHeader
        title="All Cases"
        description="Every case, including archived and closed ones. Search and filter to find a case."
        actions={
          <Button asChild>
            <Link href="/cases/new/">
              <Plus /> Add new case
            </Link>
          </Button>
        }
      />
      <Suspense fallback={<LoadingBlock rows={8} />}>
        <CaseTable queue="all" emptyTitle="No cases yet" emptyDescription="Create your first case to get started." />
      </Suspense>
    </>
  );
}
