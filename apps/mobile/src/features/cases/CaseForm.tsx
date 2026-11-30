import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { Controller, useForm, type Resolver } from 'react-hook-form';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from 'react-native';
import { duplicateCaseCodes, isCmsError, useCreateCase, useUpdateCase } from '@cms/api';
import { caseInputSchema, type CaseInput, type CreateCaseResult } from '@cms/shared';
import { FIELDS, emptyCaseForm, toCaseInput, type CaseFormValues } from './caseFormValues';
import { showDialog } from '@/components/Dialog';
import { DateField, SelectField, SwitchRow, TextField } from '@/components/fields';
import { Button, Card, InlineError, SectionTitle } from '@/components/ui';
import { errorMessage, fieldErrorMap } from '@/lib/errors';
import { useCompanyOptions } from '@/lib/useCompanyOptions';
import { colors, font, lineHeight, spacing } from '@/theme';

export { caseToForm, emptyCaseForm, toCaseInput, type CaseFormValues } from './caseFormValues';

const FRIENDLY: Record<string, string> = {
  claim_amount: 'Enter the amount in numbers only, for example 1500000.',
  company_id: 'Choose the company that gave you this case.',
  appointment_date: 'Choose the appointment date.',
  case_title: 'Type the case title, for example “Ram Kumar vs Shyam Lal”.',
  claimant_name: 'Type the claimant’s name.',
};

/** react-hook-form resolver backed by the shared zod schema. */
const resolver: Resolver<CaseFormValues> = async (values) => {
  const r = caseInputSchema.safeParse(toCaseInput(values));
  if (r.success) return { values, errors: {} };
  const errors: Record<string, { type: string; message: string }> = {};
  for (const issue of r.error.issues) {
    const k = String(issue.path[0] ?? '_');
    if (!errors[k]) errors[k] = { type: issue.code, message: FRIENDLY[k] ?? issue.message };
  }
  return { values: {}, errors };
};

type Duplicates = Extract<CreateCaseResult, { status: 'duplicate' }>['duplicates'];

export function CaseForm({ mode, initial, caseId }: { mode: 'create' | 'edit'; initial?: CaseFormValues; caseId?: string }) {
  const create = useCreateCase();
  const update = useUpdateCase();
  const [needsRegistration, setNeedsRegistration] = useState(false);
  const [duplicates, setDuplicates] = useState<Duplicates | null>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);

  const defaults = useMemo(() => initial ?? emptyCaseForm(), [initial]);
  const { control, handleSubmit, formState, setError, getValues, reset } = useForm<CaseFormValues>({ resolver, defaultValues: defaults, mode: 'onTouched' });
  useEffect(() => reset(defaults), [defaults, reset]);

  const companies = useCompanyOptions({ activeOnly: true, keepId: defaults.company_id || null });
  const [editDuplicates, setEditDuplicates] = useState<{ codes: string[]; patch: Partial<CaseInput> } | null>(null);
  // A DUPLICATE from update_case is shown in the duplicate card, not as a generic error.
  const updateError = update.error && update.error.code === 'DUPLICATE' && editDuplicates ? null : update.error;
  const mutationError = create.error ?? updateError;

  const applyServerErrors = (e: unknown) => {
    const map = fieldErrorMap(e);
    for (const [k, msg] of Object.entries(map)) if ((FIELDS as string[]).includes(k)) setError(k as keyof CaseFormValues, { message: msg });
  };

  const submitCreate = (values: CaseFormValues, allowDuplicate: boolean) => {
    create.mutate(
      { case: toCaseInput(values), needs_registration: needsRegistration, allow_duplicate: allowDuplicate },
      {
        onSuccess: (res) => {
          if (res.status === 'duplicate') {
            setDuplicates(res.duplicates);
            scrollRef.current?.scrollTo({ y: 0, animated: true });
            return;
          }
          setDuplicates(null);
          router.replace({ pathname: '/case/[id]', params: { id: res.case_id } });
        },
        onError: applyServerErrors,
      },
    );
  };

  const submitUpdate = (patch: Partial<CaseInput>, allowDuplicate: boolean) => {
    if (!caseId) return;
    update.mutate(
      { caseId, patch, allowDuplicate },
      {
        onSuccess: () => {
          setEditDuplicates(null);
          router.back();
        },
        onError: (e) => {
          if (isCmsError(e) && e.code === 'DUPLICATE') {
            setEditDuplicates({ codes: duplicateCaseCodes(e), patch });
            scrollRef.current?.scrollTo({ y: 0, animated: true });
            return;
          }
          applyServerErrors(e);
        },
      },
    );
  };

  const onSubmit = () =>
    void handleSubmit(
    (values) => {
      if (mode === 'create') return submitCreate(values, false);
      if (!caseId) return;
      const input = toCaseInput(values);
      const dirty = Object.keys(formState.dirtyFields) as (keyof CaseFormValues)[];
      const patch = Object.fromEntries(dirty.map((k) => [k, input[k]])) as Partial<CaseInput>;
      if (dirty.length === 0) return router.back();
      submitUpdate(patch, false);
    },
    () =>
      showDialog('Some details need fixing', 'Look for the red messages under the fields, fix them, then try again.', [{ text: 'Fix the details' }], {
        icon: 'alert-circle-outline',
      }),
  )();

  const text = (name: keyof CaseFormValues, label: string, extra: Partial<ComponentProps<typeof TextField>> = {}) => (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <TextField label={label} value={field.value} onChangeText={field.onChange} onBlur={field.onBlur} error={fieldState.error?.message} {...extra} />
      )}
    />
  );

  const date = (name: 'appointment_date' | 'accident_date', label: string, required?: boolean) => (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <DateField label={label} value={field.value} onChange={(v) => field.onChange(v ?? '')} required={required} clearable={!required} maximumDate={new Date()} error={fieldState.error?.message} />
      )}
    />
  );

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView ref={scrollRef} contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        {duplicates ? (
          <Card style={styles.dup}>
            <Text style={styles.dupTitle} accessibilityRole="header">
              This case may already be saved
            </Text>
            <Text style={styles.dupText}>These cases have the same appointment reference or claim number. Tap one to look at it.</Text>
            {duplicates.map((d) => (
              <Pressable key={d.id} onPress={() => router.push({ pathname: '/case/[id]', params: { id: d.id } })} style={styles.dupRow} accessibilityRole="link">
                <Text style={styles.dupCode}>{d.case_code}</Text>
                <Text style={styles.dupText} numberOfLines={2}>
                  {d.case_title} · same {d.match === 'claim_number' ? 'claim number' : 'appointment reference'}
                </Text>
              </Pressable>
            ))}
            <View style={{ gap: spacing.sm, marginTop: spacing.md }}>
              <Button title="Add as a new case anyway" icon="add-circle-outline" fullWidth onPress={() => submitCreate(getValues(), true)} loading={create.isPending} />
              <Button title="Go back and check" variant="secondary" fullWidth onPress={() => setDuplicates(null)} />
            </View>
          </Card>
        ) : null}

        {editDuplicates ? (
          <Card style={styles.dup}>
            <Text style={styles.dupTitle} accessibilityRole="header">
              Another case has the same details
            </Text>
            <Text style={styles.dupText}>
              With these changes, the company and appointment reference or claim number match{' '}
              {editDuplicates.codes.length ? 'these cases:' : 'another case.'}
            </Text>
            {editDuplicates.codes.map((code) => (
              <Text key={code} style={[styles.dupCode, styles.dupRow]}>
                {code}
              </Text>
            ))}
            <View style={{ gap: spacing.sm, marginTop: spacing.md }}>
              <Button title="Save changes anyway" icon="checkmark" fullWidth onPress={() => submitUpdate(editDuplicates.patch, true)} loading={update.isPending} />
              <Button title="Go back and check" variant="secondary" fullWidth onPress={() => setEditDuplicates(null)} />
            </View>
          </Card>
        ) : null}

        <SectionTitle title="Company and appointment" subtitle="Who gave you this case, and when." />
        <Card>
          <Controller
            control={control}
            name="company_id"
            render={({ field, fieldState }) => (
              <SelectField
                label="Insurance company that gave the case"
                required
                value={field.value || null}
                options={companies.options}
                loading={companies.isLoading}
                searchable
                placeholder={companies.options.length === 0 && !companies.isLoading ? 'Add a company first (More, then Companies)' : 'Choose a company'}
                onChange={(v) => field.onChange(v ?? '')}
                error={fieldState.error?.message}
              />
            )}
          />
          {date('appointment_date', 'Appointment date', true)}
          {text('appointment_ref_no', 'Appointment reference number', { autoCapitalize: 'characters' })}
        </Card>

        <SectionTitle title="Case details" />
        <Card>
          {text('case_title', 'Case title', { required: true, placeholder: 'e.g. Ram Kumar vs Shyam Lal and others' })}
          {text('case_number', 'Case number', { placeholder: 'e.g. MACP 123/2025' })}
          {text('case_type', 'Case type', { placeholder: 'e.g. MACT' })}
          {text('court_name', 'Court', { placeholder: 'e.g. MACT, Lucknow' })}
          {text('district', 'District')}
          {text('state', 'State')}
          {text('description', 'Description', { multiline: true, maxLength: 5000 })}
          {text('remarks', 'Remarks', { multiline: true, maxLength: 5000 })}
        </Card>

        <SectionTitle title="Parties" />
        <Card>
          {text('claimant_name', 'Claimant name', { required: true })}
          {text('opposite_party_name', 'Opposite party')}
        </Card>

        <SectionTitle title="Claim and vehicle" />
        <Card>
          {text('insurance_company', 'Insurer, if different from the company above')}
          {text('policy_number', 'Policy number', { autoCapitalize: 'characters' })}
          {text('claim_number', 'Claim number', { autoCapitalize: 'characters' })}
          {date('accident_date', 'Accident date')}
          {text('vehicle_reg_no', 'Vehicle registration number', { autoCapitalize: 'characters', placeholder: 'e.g. UP32AB1234' })}
          {text('claim_amount', 'Claim amount in rupees (₹)', { keyboardType: 'decimal-pad', placeholder: 'e.g. 1500000' })}
        </Card>

        {mode === 'create' ? (
          <>
            <SectionTitle title="Registration" />
            <Card>
              <SwitchRow
                label="Does this case need registration?"
                description={
                  needsRegistration
                    ? 'Yes: the case starts in “Registration pending” until you get it back.'
                    : 'No: the case starts in “My allocated cases”.'
                }
                value={needsRegistration}
                onChange={setNeedsRegistration}
              />
            </Card>
          </>
        ) : null}

        <View style={{ marginTop: spacing.xl, gap: spacing.md }}>
          <InlineError message={mutationError ? errorMessage(mutationError) : null} />
          <Button
            title={mode === 'create' ? 'Add case' : 'Save changes'}
            icon={mode === 'create' ? 'add-circle-outline' : 'checkmark'}
            fullWidth
            onPress={onSubmit}
            loading={create.isPending || update.isPending}
            testID="case-form-submit"
          />
          <Button title="Cancel" variant="ghost" fullWidth onPress={() => router.back()} />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: spacing.lg, paddingBottom: spacing.xxl * 2 },
  dup: { backgroundColor: colors.warningSoft, borderColor: colors.warning, marginBottom: spacing.sm },
  dupTitle: { fontSize: font.title, lineHeight: lineHeight.title, fontWeight: '700', color: colors.text },
  dupText: { fontSize: font.body, lineHeight: lineHeight.body, color: colors.text, marginTop: 2, flexShrink: 1 },
  dupRow: { paddingVertical: spacing.sm, minHeight: 48, justifyContent: 'center' },
  dupCode: { fontSize: font.body, fontWeight: '700', color: colors.primary },
});
