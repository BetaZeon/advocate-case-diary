import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { Controller, useForm, type Resolver } from 'react-hook-form';
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from 'react-native';
import { duplicateCaseCodes, isCmsError, useCreateCase, useUpdateCase } from '@cms/api';
import { caseInputSchema, type CaseInput, type CreateCaseResult } from '@cms/shared';
import { FIELDS, emptyCaseForm, toCaseInput, type CaseFormValues } from './caseFormValues';
import { DateField, SelectField, SwitchRow, TextField } from '@/components/fields';
import { Button, Card, InlineError, SectionTitle } from '@/components/ui';
import { errorMessage, fieldErrorMap } from '@/lib/errors';
import { useCompanyOptions } from '@/lib/useCompanyOptions';
import { useIsOnline } from '@/providers/NetworkProvider';
import { colors, font, spacing } from '@/theme';

export { caseToForm, emptyCaseForm, toCaseInput, type CaseFormValues } from './caseFormValues';

/** react-hook-form resolver backed by the shared zod schema. */
const resolver: Resolver<CaseFormValues> = async (values) => {
  const r = caseInputSchema.safeParse(toCaseInput(values));
  if (r.success) return { values, errors: {} };
  const errors: Record<string, { type: string; message: string }> = {};
  for (const issue of r.error.issues) {
    const k = String(issue.path[0] ?? '_');
    if (!errors[k]) errors[k] = { type: issue.code, message: k === 'claim_amount' ? 'Enter a valid amount' : issue.message };
  }
  return { values: {}, errors };
};

type Duplicates = Extract<CreateCaseResult, { status: 'duplicate' }>['duplicates'];

export function CaseForm({ mode, initial, caseId }: { mode: 'create' | 'edit'; initial?: CaseFormValues; caseId?: string }) {
  const online = useIsOnline();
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
    () => Alert.alert('Check the form', 'Some required fields are missing or invalid.'),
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
            <Text style={styles.dupTitle}>Possible duplicate</Text>
            <Text style={styles.dupText}>These existing cases have the same appointment reference or claim number:</Text>
            {duplicates.map((d) => (
              <Pressable key={d.id} onPress={() => router.push({ pathname: '/case/[id]', params: { id: d.id } })} style={styles.dupRow} accessibilityRole="link">
                <Text style={styles.dupCode}>{d.case_code}</Text>
                <Text style={styles.dupText} numberOfLines={1}>
                  {d.case_title} · matches {d.match === 'claim_number' ? 'claim no.' : 'appointment ref.'}
                </Text>
              </Pressable>
            ))}
            <View style={{ flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md }}>
              <Button title="Review" variant="secondary" compact onPress={() => setDuplicates(null)} style={{ flex: 1 }} />
              <Button title="Create anyway" compact onPress={() => submitCreate(getValues(), true)} loading={create.isPending} style={{ flex: 1.4 }} />
            </View>
          </Card>
        ) : null}

        {editDuplicates ? (
          <Card style={styles.dup}>
            <Text style={styles.dupTitle}>Possible duplicate</Text>
            <Text style={styles.dupText}>
              With these changes the company + appointment reference or claim number matches{' '}
              {editDuplicates.codes.length ? 'these existing cases:' : 'an existing case.'}
            </Text>
            {editDuplicates.codes.map((code) => (
              <Text key={code} style={[styles.dupCode, styles.dupRow]}>
                {code}
              </Text>
            ))}
            <View style={{ flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md }}>
              <Button title="Review" variant="secondary" compact onPress={() => setEditDuplicates(null)} style={{ flex: 1 }} />
              <Button title="Save anyway" compact onPress={() => submitUpdate(editDuplicates.patch, true)} loading={update.isPending} style={{ flex: 1.4 }} />
            </View>
          </Card>
        ) : null}

        <SectionTitle title="Appointment" />
        <Card>
          <Controller
            control={control}
            name="company_id"
            render={({ field, fieldState }) => (
              <SelectField
                label="Insurance company (assigned by)"
                required
                value={field.value || null}
                options={companies.options}
                loading={companies.isLoading}
                searchable
                placeholder={companies.options.length === 0 && !companies.isLoading ? 'Add a company first (More → Companies)' : 'Select company'}
                onChange={(v) => field.onChange(v ?? '')}
                error={fieldState.error?.message}
              />
            )}
          />
          {date('appointment_date', 'Appointment date', true)}
          {text('appointment_ref_no', 'Appointment ref. no.', { autoCapitalize: 'characters' })}
          {mode === 'create' ? (
            <SwitchRow
              label="Needs registration?"
              description="On: the case starts in Registration Pending (sent for registration). Off: it starts in My Allocated Cases."
              value={needsRegistration}
              onChange={setNeedsRegistration}
            />
          ) : null}
        </Card>

        <SectionTitle title="Case" />
        <Card>
          {text('case_title', 'Case title', { required: true, placeholder: 'e.g. Ram Kumar vs Shyam Lal & Ors.' })}
          {text('case_number', 'Case number', { placeholder: 'e.g. MACP 123/2025' })}
          {text('case_type', 'Case type', { placeholder: 'e.g. MACT' })}
          {text('court_name', 'Court', { placeholder: 'e.g. MACT, Lucknow' })}
          <View style={styles.row}>
            <View style={{ flex: 1 }}>{text('district', 'District')}</View>
            <View style={{ flex: 1 }}>{text('state', 'State')}</View>
          </View>
        </Card>

        <SectionTitle title="Parties" />
        <Card>
          {text('claimant_name', 'Claimant name', { required: true })}
          {text('opposite_party_name', 'Opposite party')}
        </Card>

        <SectionTitle title="Insurance / claim" />
        <Card>
          {text('insurance_company', 'Insurer (if different)')}
          {text('policy_number', 'Policy number', { autoCapitalize: 'characters' })}
          {text('claim_number', 'Claim number', { autoCapitalize: 'characters' })}
          {date('accident_date', 'Accident date')}
          {text('vehicle_reg_no', 'Vehicle reg. no.', { autoCapitalize: 'characters', placeholder: 'e.g. UP32AB1234' })}
          {text('claim_amount', 'Claim amount (₹)', { keyboardType: 'decimal-pad', placeholder: 'e.g. 1500000' })}
        </Card>

        <SectionTitle title="Notes" />
        <Card>
          {text('description', 'Description', { multiline: true, maxLength: 5000 })}
          {text('remarks', 'Remarks', { multiline: true, maxLength: 5000 })}
        </Card>

        <View style={{ marginTop: spacing.lg, gap: spacing.sm }}>
          {!online ? <InlineError message="You're offline — saving needs a connection." /> : null}
          <InlineError message={mutationError ? errorMessage(mutationError) : null} />
          <Button
            title={mode === 'create' ? 'Create case' : 'Save changes'}
            icon="checkmark"
            onPress={onSubmit}
            loading={create.isPending || update.isPending}
            disabled={!online}
          />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: spacing.lg, paddingBottom: spacing.xxl * 2 },
  row: { flexDirection: 'row', gap: spacing.sm },
  dup: { backgroundColor: colors.warningBg, borderColor: colors.warning, marginBottom: spacing.sm },
  dupTitle: { fontSize: font.lg, fontWeight: '700', color: colors.warning },
  dupText: { fontSize: font.sm, color: colors.text, marginTop: 2, flexShrink: 1 },
  dupRow: { paddingVertical: spacing.sm, minHeight: 44, justifyContent: 'center' },
  dupCode: { fontSize: font.sm, fontWeight: '700', color: colors.primary },
});
