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
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-6">
      {formError ? (
        <div role="alert" className="flex items-start gap-3 rounded-xl border-2 border-red-300 bg-danger-soft px-4 py-3 text-base font-semibold text-red-900">
          <AlertTriangle className="mt-0.5 size-5 shrink-0" aria-hidden />
          {formError}
        </div>
      ) : null}
      <Card>
        <CardHeader>
          <CardTitle>Company and appointment</CardTitle>
          <CardDescription>Which insurance company appointed you, and when.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          <Field id="case-company_id" label="Company" error={errors.company_id?.message} required hint="The insurance company that sent you this case.">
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
          {text('appointment_date', 'Appointment date', { required: true, type: 'date', hint: 'Days pending are counted from this date.' })}
          {text('appointment_ref_no', 'Appointment ref. no.', { hint: 'As written on the appointment letter.' })}
          {companies.data && companies.data.length === 0 ? (
            <p className="flex items-start gap-2 rounded-lg bg-warning-soft p-3 text-base text-amber-900 sm:col-span-2 lg:col-span-3">
              <AlertTriangle className="mt-0.5 size-5 shrink-0" aria-hidden />
              <span>
                There are no active companies yet.{' '}
                <Link href="/companies/" className="font-semibold underline">
                  Add a company
                </Link>{' '}
                first.
              </span>
            </p>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Case details</CardTitle>
          <CardDescription>The case as it appears in court.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {text('case_title', 'Case title', { required: true, placeholder: 'e.g. Ram Kumar vs. ABC & Others' })}
          {text('case_number', 'Case number', { placeholder: 'e.g. MACT 123/2026' })}
          {text('case_type', 'Case type', { placeholder: 'e.g. MACT' })}
          {text('court_name', 'Court name')}
          {text('district', 'District')}
          {text('state', 'State')}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Parties</CardTitle>
          <CardDescription>Who is claiming, and against whom.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {text('claimant_name', 'Claimant name', { required: true })}
          {text('opposite_party_name', 'Opposite party')}
          {text('insurance_company', 'Insurance company (as in policy)', { hint: 'Only if different from the company above.' })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Claim and vehicle</CardTitle>
          <CardDescription>Policy, claim and accident details.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {text('policy_number', 'Policy number')}
          {text('claim_number', 'Claim number')}
          {text('accident_date', 'Accident date', { type: 'date' })}
          {text('vehicle_reg_no', 'Vehicle reg. no.', { placeholder: 'e.g. UP32AB1234' })}
          <Field id="case-claim_amount" label="Claim amount (₹)" error={errors.claim_amount?.message} hint="Numbers only, without commas.">
            {(p) => <Input {...p} type="number" inputMode="decimal" min={0} step="1" {...form.register('claim_amount')} />}
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Notes</CardTitle>
          <CardDescription>Anything else you want to remember about this case.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5 md:grid-cols-2">
          <Field id="case-description" label="Description" error={errors.description?.message}>
            {(p) => <Textarea {...p} rows={4} {...form.register('description')} />}
          </Field>
          <Field id="case-remarks" label="Remarks" error={errors.remarks?.message}>
            {(p) => <Textarea {...p} rows={4} {...form.register('remarks')} />}
          </Field>
        </CardContent>
      </Card>

      {!isEdit ? (
        <Card>
          <CardHeader>
            <CardTitle>Registration</CardTitle>
            <CardDescription>Some companies must register a case before you start work on it.</CardDescription>
          </CardHeader>
          <CardContent>
            <label className="flex min-h-14 cursor-pointer items-start gap-3 rounded-lg border bg-white p-4 text-base hover:bg-primary-soft">
              <input
                type="checkbox"
                className="mt-1 size-6 shrink-0 accent-primary"
                checked={needsRegistration}
                onChange={(e) => setNeedsRegistration(e.target.checked)}
              />
              <span>
                <span className="font-semibold">Needs registration?</span>
                <span className="block text-text-secondary">
                  Tick this if the case must first be sent to the company for registration. It will start in Registration Pending
                  instead of My Allocated Cases.
                </span>
              </span>
            </label>
          </CardContent>
        </Card>
      ) : null}

      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" size="lg" onClick={() => router.back()}>
          Cancel
        </Button>
        <Button type="submit" size="lg" disabled={busy}>
          <Save /> {busy ? 'Saving…' : isEdit ? 'Save case' : 'Add case'}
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
                <Link href={caseHref(d.id)} target="_blank" className="font-mono text-sm font-semibold text-primary hover:underline">
                  {d.case_code}
                </Link>
                <span className="font-medium">{d.case_title}</span>
                <span className="text-sm text-muted-foreground">Matches on {d.match === 'claim_number' ? 'claim number' : 'appointment ref. no.'}</span>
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
              {create.isPending ? 'Adding…' : 'Add case anyway'}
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
              <li key={code} className="p-2.5 font-mono text-sm font-semibold">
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
