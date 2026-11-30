'use client';
import { useEffect } from 'react';
import { useForm, type Path } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { toast } from 'sonner';
import { companyInputSchema, type Company } from '@cms/shared';
import { isCmsError, useCreateCompany, useUpdateCompany } from '@cms/api';
import { Button } from '@/components/ui/button';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Field } from '@/components/ui/field';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';

type In = z.input<typeof companyInputSchema>;
type Out = z.output<typeof companyInputSchema>;

function defaults(c?: Company | null): In {
  return {
    name: c?.name ?? '',
    address: c?.address ?? '',
    contact_person: c?.contact_person ?? '',
    contact_number: c?.contact_number ?? '',
    email: c?.email ?? '',
    office_address: c?.office_address ?? '',
    remarks: c?.remarks ?? '',
    status: c?.status ?? 'active',
  };
}

export function CompanyDialog({ open, onOpenChange, company }: { open: boolean; onOpenChange: (o: boolean) => void; company?: Company | null }) {
  const form = useForm<In, unknown, Out>({ resolver: zodResolver(companyInputSchema), defaultValues: defaults(company) });
  const create = useCreateCompany();
  const update = useUpdateCompany();
  useEffect(() => {
    if (open) form.reset(defaults(company));
  }, [open, company, form]);

  const onError = (e: unknown) => {
    if (isCmsError(e)) {
      if (e.fieldErrors) for (const [k, m] of Object.entries(e.fieldErrors)) form.setError(k as Path<In>, { message: m[0] });
      if (e.code === 'DUPLICATE') form.setError('name', { message: e.message });
    }
    toast.error(e instanceof Error ? e.message : 'Could not save company');
  };

  const onSubmit = form.handleSubmit((v) => {
    if (company) {
      update.mutate(
        { id: company.id, patch: v },
        {
          onSuccess: () => {
            toast.success('Company updated');
            onOpenChange(false);
          },
          onError,
        },
      );
    } else {
      create.mutate(v, {
        onSuccess: (c) => {
          toast.success(`Company “${c.name}” added`);
          onOpenChange(false);
        },
        onError,
      });
    }
  });
  const { errors } = form.formState;
  const busy = create.isPending || update.isPending;
  const text = (name: Exclude<keyof In, 'status'>, label: string, opts: { required?: boolean; type?: string; hint?: string } = {}) => (
    <Field id={`company-${name}`} label={label} error={errors[name]?.message} required={opts.required} hint={opts.hint}>
      {(p) => <Input {...p} type={opts.type ?? 'text'} {...form.register(name)} />}
    </Field>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
          <DialogHeader>
            <DialogTitle>{company ? 'Edit company' : 'Add company'}</DialogTitle>
            <DialogDescription>An insurance company that gives you cases. Only the company name must be filled in.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-5 sm:grid-cols-2">
            <div className="sm:col-span-2">{text('name', 'Company name', { required: true, hint: 'As you want it to appear on reports.' })}</div>
            {text('contact_person', 'Contact person')}
            {text('contact_number', 'Contact number', { type: 'tel' })}
            {text('email', 'Email', { type: 'email' })}
            <Field id="company-status" label="Status" hint="Inactive companies cannot be chosen for new cases.">
              {(p) => (
                <NativeSelect {...p} {...form.register('status')}>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </NativeSelect>
              )}
            </Field>
            <Field id="company-address" label="Address" error={errors.address?.message}>
              {(p) => <Textarea {...p} rows={2} {...form.register('address')} />}
            </Field>
            <Field id="company-office_address" label="Office address" error={errors.office_address?.message}>
              {(p) => <Textarea {...p} rows={2} {...form.register('office_address')} />}
            </Field>
            <Field id="company-remarks" label="Remarks" error={errors.remarks?.message} className="sm:col-span-2">
              {(p) => <Textarea {...p} rows={2} {...form.register('remarks')} />}
            </Field>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" size="lg" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" size="lg" disabled={busy}>
              {busy ? 'Saving…' : company ? 'Save company' : 'Add company'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
