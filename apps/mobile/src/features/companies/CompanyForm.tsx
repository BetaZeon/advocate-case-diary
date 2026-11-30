import { router } from 'expo-router';
import { useEffect, type ComponentProps, type ReactNode } from 'react';
import { Controller, useForm, type Resolver } from 'react-hook-form';
import { KeyboardAvoidingView, Platform, ScrollView } from 'react-native';
import { useCreateCompany, useUpdateCompany } from '@cms/api';
import { companyInputSchema, type Company, type CompanyInput } from '@cms/shared';
import { TextField } from '@/components/fields';
import { Button, Card, InlineError, SectionTitle } from '@/components/ui';
import { errorMessage, fieldErrorMap } from '@/lib/errors';
import { spacing } from '@/theme';

type Values = { name: string; contact_person: string; contact_number: string; email: string; address: string; office_address: string; remarks: string };
const KEYS: (keyof Values)[] = ['name', 'contact_person', 'contact_number', 'email', 'address', 'office_address', 'remarks'];

const toInput = (v: Values): CompanyInput => Object.fromEntries(KEYS.map((k) => [k, v[k].trim() === '' ? null : v[k]])) as CompanyInput;

const resolver: Resolver<Values> = async (values) => {
  const r = companyInputSchema.safeParse({ ...toInput(values), name: values.name });
  if (r.success) return { values, errors: {} };
  const errors: Record<string, { type: string; message: string }> = {};
  for (const i of r.error.issues) {
    const k = String(i.path[0] ?? '_');
    if (!errors[k]) errors[k] = { type: i.code, message: k === 'email' ? 'Enter a full email address, like name@example.com.' : k === 'name' ? 'Type the company name.' : i.message };
  }
  return { values: {}, errors };
};

/** `extra` is shown after the Contact card (e.g. the company's email contacts on the company page). */
export function CompanyForm({ company, extra }: { company?: Company; extra?: ReactNode }) {
  const create = useCreateCompany();
  const update = useUpdateCompany();
  const defaults: Values = Object.fromEntries(KEYS.map((k) => [k, (company?.[k] as string | null | undefined) ?? ''])) as Values;
  const { control, handleSubmit, setError, reset, formState } = useForm<Values>({ resolver, defaultValues: defaults, mode: 'onTouched' });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => reset(defaults), [company?.id, company?.updated_at]);

  const onError = (e: unknown) => {
    for (const [k, m] of Object.entries(fieldErrorMap(e))) if ((KEYS as string[]).includes(k)) setError(k as keyof Values, { message: m });
  };

  const submit = handleSubmit((v) => {
    const input = toInput(v);
    input.name = v.name.trim();
    if (company) {
      const dirty = Object.keys(formState.dirtyFields) as (keyof Values)[];
      if (dirty.length === 0) return router.back();
      const patch = Object.fromEntries(dirty.map((k) => [k, input[k]])) as Partial<CompanyInput>;
      update.mutate({ id: company.id, patch }, { onSuccess: () => router.back(), onError });
    } else {
      create.mutate(input, { onSuccess: () => router.back(), onError });
    }
  });

  const field = (name: keyof Values, label: string, extra: Partial<ComponentProps<typeof TextField>> = {}) => (
    <Controller
      control={control}
      name={name}
      render={({ field: f, fieldState }) => <TextField label={label} value={f.value} onChangeText={f.onChange} onBlur={f.onBlur} error={fieldState.error?.message} {...extra} />}
    />
  );

  const err = create.error ?? update.error;
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={{ padding: spacing.lg, paddingBottom: spacing.xxl * 2, gap: spacing.sm }} keyboardShouldPersistTaps="handled">
        <SectionTitle title="Company" subtitle="Only the name is needed. You can add the rest later." />
        <Card>
          {field('name', 'Company name', { required: true, placeholder: 'e.g. ICICI Lombard General Insurance' })}
        </Card>
        <SectionTitle title="Contact" />
        <Card>
          {field('contact_person', 'Contact person (optional)')}
          {field('contact_number', 'Phone number (optional)', { keyboardType: 'phone-pad' })}
          {field('email', 'Email (optional)', { keyboardType: 'email-address', autoCapitalize: 'none' })}
        </Card>
        {extra}
        <SectionTitle title="Address and notes" />
        <Card>
          {field('address', 'Address (optional)', { multiline: true })}
          {field('office_address', 'Office address (optional)', { multiline: true })}
          {field('remarks', 'Notes (optional)', { multiline: true })}
        </Card>
        <InlineError message={err ? errorMessage(err) : null} />
        <Button
          title={company ? 'Save changes' : 'Add company'}
          icon={company ? 'checkmark' : 'add-circle-outline'}
          fullWidth
          onPress={submit}
          loading={create.isPending || update.isPending}
          style={{ marginTop: spacing.lg }}
        />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
