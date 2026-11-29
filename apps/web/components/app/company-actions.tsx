'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { MoreHorizontal, Pencil, Power, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { Company } from '@cms/shared';
import { useDeleteCompany, useSetCompanyStatus } from '@cms/api';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { CompanyDialog } from './company-dialog';
import { ConfirmDialog } from './confirm-dialog';

export function CompanyActions({ company, afterDelete, asButtons }: { company: Company; afterDelete?: string; asButtons?: boolean }) {
  const router = useRouter();
  const [edit, setEdit] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmStatus, setConfirmStatus] = useState(false);
  const setStatus = useSetCompanyStatus();
  const del = useDeleteCompany();
  const nextStatus = company.status === 'active' ? 'inactive' : 'active';
  const statusLabel = company.status === 'active' ? 'Deactivate' : 'Activate';

  const doStatus = () =>
    setStatus.mutate(
      { id: company.id, status: nextStatus },
      {
        onSuccess: () => {
          toast.success(`${company.name} is now ${nextStatus}`);
          setConfirmStatus(false);
        },
        onError: (e) => toast.error(e.message),
      },
    );
  const doDelete = () =>
    del.mutate(company.id, {
      onSuccess: () => {
        toast.success(`Company “${company.name}” deleted`);
        setConfirmDelete(false);
        if (afterDelete) router.push(afterDelete);
      },
      onError: (e) => {
        setConfirmDelete(false);
        toast.error(e.message);
      },
    });

  return (
    <>
      {asButtons ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => setEdit(true)}>
            <Pencil /> Edit
          </Button>
          <Button variant="outline" size="sm" onClick={() => setConfirmStatus(true)}>
            <Power /> {statusLabel}
          </Button>
          <Button variant="outline" size="sm" className="text-red-700" onClick={() => setConfirmDelete(true)}>
            <Trash2 /> Delete
          </Button>
        </div>
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="size-8" aria-label={`Actions for ${company.name}`}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => setEdit(true)}>
              <Pencil /> Edit
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setConfirmStatus(true)}>
              <Power /> {statusLabel}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-red-700" onSelect={() => setConfirmDelete(true)}>
              <Trash2 /> Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <CompanyDialog open={edit} onOpenChange={setEdit} company={company} />
      <ConfirmDialog
        open={confirmStatus}
        onOpenChange={setConfirmStatus}
        title={`${statusLabel} ${company.name}?`}
        description={
          nextStatus === 'inactive'
            ? 'Inactive companies cannot be selected for new cases. Existing cases are not affected.'
            : 'The company will be available again when creating cases.'
        }
        confirmLabel={statusLabel}
        busy={setStatus.isPending}
        onConfirm={doStatus}
      />
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${company.name}?`}
        description="This permanently removes the company. Companies that have cases cannot be deleted – mark them Inactive instead."
        confirmLabel="Delete"
        destructive
        busy={del.isPending}
        onConfirm={doDelete}
      />
    </>
  );
}
