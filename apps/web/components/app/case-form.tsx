'use client';
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useForm, type Path } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { AlertTriangle, Save } from 'lucide-react';
import { caseInputSchema, type CaseRow, type CreateCaseResult } from '@cms/shared';
import { duplicateCaseCodes, isCmsError, useCompanies, useCreateCase, useUpdateCase, type CaseDetail } from '@cms/api';
import { Button } from '@/components/ui/button';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Field } from '@/components/ui/field';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { caseHref } from '@/lib/routes';

/** Form variant of the shared schema: empty claim amount → null instead of 0. */
const formSchema = caseInputSchema.extend({
  claim_amount: z
    .union([z.literal(''), z.coerce.number({ invalid_type_error: 'Enter a valid amount' }).nonnegative('Amount cannot be negative')])
    .optional()
    .nullable()
    .transform((v) => (v === '' || v == null ? null : v)),
});
type FormIn = z.input<typeof formSchema>;
type FormOut = z.output<typeof formSchema>;

const FIELDS = [
  'company_id',
  'appointment_ref_no',
  'appointment_date',
  'case_number',
  'case_type',
  'case_title',
  'court_name',
  'district',
  'state',
  'claimant_name',
  'opposite_party_name',
  'insurance_company',
  'policy_number',
  'claim_number',
  'accident_date',
  'vehicle_reg_no',
  'claim_amount',
  'description',
  'remarks',
] as const satisfies readonly (keyof FormIn & keyof CaseRow)[];

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function defaultsFrom(c?: CaseDetail): FormIn {
  const out: Record<string, unknown> = {};
  for (const f of FIELDS) {
    const v = c ? c[f] : undefined;
    out[f] = v == null ? '' : typeof v === 'number' ? String(v) : v;
  }
  if (!c) out.appointment_date = todayIso();
  return out as FormIn;
}

type Duplicates = Extract<CreateCaseResult, { status: 'duplicate' }>['duplicates'];

export function CaseForm({ existing }: { existing?: CaseDetail }) {
  const router = useRouter();
  const isEdit = !!existing;
  const companies = useCompanies({ status: 'active' });
  const [needsRegistration, setNeedsRegistration] = useState(false);
  const [duplicates, setDuplicates] = useState<Duplicates | null>(null);
  const [pending, setPending] = useState<FormOut | null>(null);
  /** Case codes the edited case would duplicate (update_case raised DUPLICATE). */
  const [editDuplicates, setEditDuplicates] = useState<string[] | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<FormIn, unknown, FormOut>({ resolver: zodResolver(formSchema), defaultValues: defaultsFrom(existing) });
  const { errors } = form.formState;

  const companyOptions = useMemo(() => {
    const list = companies.data ?? [];
    if (existing && !list.some((c) => c.id === existing.company_id)) return [{ ...existing.company }, ...list];
    return list;
  }, [companies.data, existing]);

  const handleError = (e: unknown) => {
    if (isCmsError(e) && e.fieldErrors) {
      let first = true;
      for (const [k, msgs] of Object.entries(e.fieldErrors)) {
        if ((FIELDS as readonly string[]).includes(k)) {
          form.setError(k as Path<FormIn>, { message: msgs[0] }, { shouldFocus: first });
          first = false;
        }
      }
    }
    const msg = e instanceof Error ? e.message : 'Could not save the case.';
    setFormError(msg);
    toast.error(msg);
  };

  const create = useCreateCase();
  const update = useUpdateCase();

  const doCreate = (values: FormOut, allowDuplicate: boolean) => {
    setFormError(null);
    create.mutate(
      { case: values, needs_registration: needsRegistration, allow_duplicate: allowDuplicate },
      {
        onSuccess: (res) => {
          if (res.status === 'duplicate') {
            setPending(values);
            setDuplicates(res.duplicates);
            return;
          }
          setDuplicates(null);
          toast.success(`Case ${res.case_code} created`);
          router.push(caseHref(res.case_id));
        },
        onError: handleError,
      },
    );
  };

  // mutateAsync (not mutate callbacks): a successful save invalidates the case, the edit page re-keys this form by
  // updated_at and unmounts it, and per-call mutate callbacks are dropped on unmount.
  const doUpdate = async (values: FormOut, allowDuplicate: boolean) => {
    if (!existing) return;
    setFormError(null);
    try {
      await update.mutateAsync({ caseId: existing.id, patch: values, allowDuplicate });
    } catch (e) {
      if (isCmsError(e) && e.code === 'DUPLICATE' && !allowDuplicate) {
        setPending(values);
        setEditDuplicates(duplicateCaseCodes(e));
        return;
      }
      handleError(e);
      return;
    }
    setEditDuplicates(null);
    toast.success('Case updated');
    router.push(caseHref(existing.id));
  };

  const onSubmit = form.handleSubmit(
    (values) => {
      if (isEdit) {
        void doUpdate(values, false);
      } else {
        doCreate(values, false);
      }
    },
    () => setFormError('Please correct the highlighted fields.'),
  );

  const busy = create.isPending || update.isPending;
  const text = (name: (typeof FIELDS)[number], label: string, opts: { required?: boolean; type?: string; placeholder?: string; hint?: string } = {}) => (
    <Field id={`case-${name}`} label={label} error={errors[name]?.message} required={opts.required} hint={opts.hint}>
      {(p) => <Input {...p} type={opts.type ?? 'text'} placeholder={opts.placeholder} {...form.register(name)} />}
    </Field>
  );

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      {formError ? (
        <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {formError}
        </div>
      ) : null}
      <Card>
        <CardHeader>
          <CardTitle>Basic details</CardTitle>
          <CardDescription>Appointment by the insurance company and court details.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field id="case-company_id" label="Company" error={errors.company_id?.message} required>
            {(p) => (
              <NativeSelect {...p} {...form.register('company_id')} disabled={companies.isLoading}>
                <option value="">{companies.isLoading ? 'Loading companies…' : 'Select company…'}</option>
                {companyOptions.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.status === 'inactive' ? ' (inactive)' : ''}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
          {text('appointment_date', 'Appointment date', { required: true, type: 'date' })}
          {text('appointment_ref_no', 'Appointment ref. no.')}
          {text('case_title', 'Case title', { required: true, placeholder: 'e.g. Ram Kumar vs. ABC & Others' })}
          {text('case_number', 'Case number', { placeholder: 'e.g. MACT 123/2026' })}
          {text('case_type', 'Case type', { placeholder: 'e.g. MACT' })}
          {text('court_name', 'Court name')}
          {text('district', 'District')}
          {text('state', 'State')}
          {companies.data && companies.data.length === 0 ? (
            <p className="text-sm text-amber-800 sm:col-span-2 lg:col-span-3">
              No active companies. <Link href="/companies/" className="underline">Add a company</Link> first.
            </p>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Insurance &amp; claim</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {text('claimant_name', 'Claimant name', { required: true })}
          {text('opposite_party_name', 'Opposite party')}
          {text('insurance_company', 'Insurance company (as in policy)')}
          {text('policy_number', 'Policy number')}
          {text('claim_number', 'Claim number')}
          {text('accident_date', 'Accident date', { type: 'date' })}
          {text('vehicle_reg_no', 'Vehicle reg. no.', { placeholder: 'e.g. UP32AB1234' })}
          <Field id="case-claim_amount" label="Claim amount (₹)" error={errors.claim_amount?.message}>
            {(p) => <Input {...p} type="number" inputMode="decimal" min={0} step="1" {...form.register('claim_amount')} />}
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Additional information</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <Field id="case-description" label="Description" error={errors.description?.message}>
            {(p) => <Textarea {...p} rows={4} {...form.register('description')} />}
          </Field>
          <Field id="case-remarks" label="Remarks" error={errors.remarks?.message}>
            {(p) => <Textarea {...p} rows={4} {...form.register('remarks')} />}
          </Field>
          {!isEdit ? (
            <label className="flex items-start gap-2 rounded-md border bg-slate-50 p-3 text-sm md:col-span-2">
              <input
                type="checkbox"
                className="mt-0.5 size-4 accent-primary"
                checked={needsRegistration}
                onChange={(e) => setNeedsRegistration(e.target.checked)}
              />
              <span>
                <span className="font-medium">Needs registration?</span>
                <span className="block text-muted-foreground">
                  Tick if this case must first be sent to the company for registration. It will start in Registration Pending instead of My Allocated Cases.
                </span>
              </span>
            </label>
          ) : null}
        </CardContent>
      </Card>

      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={() => router.back()}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          <Save /> {busy ? 'Saving…' : isEdit ? 'Save changes' : 'Create case'}
        </Button>
      </div>

      <Dialog open={!!duplicates} onOpenChange={(o) => !o && setDuplicates(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="size-5 text-amber-600" aria-hidden /> Possible duplicate case
            </DialogTitle>
            <DialogDescription>The following existing case(s) have the same appointment reference or claim number.</DialogDescription>
          </DialogHeader>
          <ul className="flex flex-col divide-y rounded-md border text-sm" aria-label="Matching cases">
            {duplicates?.map((d) => (
              <li key={`${d.id}-${d.match}`} className="flex flex-col gap-0.5 p-2.5">
                <Link href={caseHref(d.id)} target="_blank" className="font-mono text-xs font-semibold text-primary hover:underline">
                  {d.case_code}
                </Link>
                <span className="font-medium">{d.case_title}</span>
                <span className="text-xs text-muted-foreground">Matches on {d.match === 'claim_number' ? 'claim number' : 'appointment ref. no.'}</span>
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDuplicates(null)}>
              Go back
            </Button>
            <Button
              disabled={create.isPending}
              onClick={() => {
                if (pending) doCreate(pending, true);
              }}
            >
              {create.isPending ? 'Creating…' : 'Create anyway'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={!!editDuplicates} onOpenChange={(o) => !o && setEditDuplicates(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="size-5 text-amber-600" aria-hidden /> Possible duplicate case
            </DialogTitle>
            <DialogDescription>
              With these changes the case has the same company and appointment reference or claim number as the following case(s).
            </DialogDescription>
          </DialogHeader>
          <ul className="flex flex-col divide-y rounded-md border text-sm" aria-label="Matching cases">
            {(editDuplicates?.length ? editDuplicates : ['another case']).map((code) => (
              <li key={code} className="p-2.5 font-mono text-xs font-semibold">
                {code}
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditDuplicates(null)}>
              Go back
            </Button>
            <Button
              disabled={update.isPending}
              onClick={() => {
                if (pending) void doUpdate(pending, true);
              }}
            >
              {update.isPending ? 'Saving…' : 'Save anyway'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </form>
  );
}
