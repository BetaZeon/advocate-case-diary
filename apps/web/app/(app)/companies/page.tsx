'use client';
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Plus, Search } from 'lucide-react';
import type { CompanyStatus } from '@cms/shared';
import { useCompanies, useDashboard } from '@cms/api';
import { Button } from '@/components/ui/button';
import { Input, NativeSelect } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { EmptyState, ErrorState, LoadingBlock, PageHeader } from '@/components/app/states';
import { CompanyDialog } from '@/components/app/company-dialog';
import { CompanyActions } from '@/components/app/company-actions';
import { companyHref } from '@/lib/routes';

export default function CompaniesPage() {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<'' | CompanyStatus>('');
  const [creating, setCreating] = useState(false);
  const q = useCompanies({ search: search.trim() || undefined, status: status || undefined });
  const dash = useDashboard();
  const counts = useMemo(() => new Map(dash.data?.company_distribution.map((c) => [c.company_id, c]) ?? []), [dash.data]);

  return (
    <>
      <PageHeader
        title="Companies"
        description="Insurance companies that assign cases to you."
        actions={
          <Button onClick={() => setCreating(true)}>
            <Plus /> Add company
          </Button>
        }
      />
      <Card className="overflow-hidden">
        <div className="flex flex-col gap-2 border-b p-3 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by name, contact person or email"
              aria-label="Search companies"
              className="pl-8"
            />
          </div>
          <NativeSelect value={status} onChange={(e) => setStatus(e.target.value as '' | CompanyStatus)} aria-label="Status filter" className="sm:w-44">
            <option value="">All statuses</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </NativeSelect>
        </div>
        {q.isLoading ? (
          <LoadingBlock rows={6} />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        ) : (q.data ?? []).length === 0 ? (
          <EmptyState
            title={search || status ? 'No companies match' : 'No companies yet'}
            action={
              !search && !status ? (
                <Button size="sm" onClick={() => setCreating(true)}>
                  <Plus /> Add company
                </Button>
              ) : undefined
            }
          />
        ) : (
          <Table aria-label="Companies">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Company</TableHead>
                <TableHead>Contact</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Active cases</TableHead>
                <TableHead className="text-right">Total cases</TableHead>
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {q.data?.map((c) => {
                const n = counts.get(c.id);
                return (
                  <TableRow key={c.id} data-company-name={c.name}>
                    <TableCell>
                      <Link href={companyHref(c.id)} className="font-medium text-foreground hover:text-primary hover:underline">
                        {c.name}
                      </Link>
                      {c.email ? <span className="block text-sm text-muted-foreground">{c.email}</span> : null}
                    </TableCell>
                    <TableCell className="text-sm">
                      {c.contact_person ?? '—'}
                      {c.contact_number ? <span className="block text-sm text-muted-foreground">{c.contact_number}</span> : null}
                    </TableCell>
                    <TableCell>
                      <Badge variant={c.status === 'active' ? 'success' : 'muted'} data-testid="company-status">
                        {c.status === 'active' ? 'Active' : 'Inactive'}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{n?.active ?? 0}</TableCell>
                    <TableCell className="text-right tabular-nums">{n?.total ?? 0}</TableCell>
                    <TableCell className="text-right">
                      <CompanyActions company={c} />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Card>
      <CompanyDialog open={creating} onOpenChange={setCreating} />
    </>
  );
}
