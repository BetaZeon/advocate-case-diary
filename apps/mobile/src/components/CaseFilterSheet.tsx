import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { CaseSortColumn } from '@cms/api';
import { CASE_LIFECYCLE, JAWABDAWA_STAGE, LABELS, REGISTRATION_STATUS, VAKALATNAMA_STATUS, type CaseFilters } from '@cms/shared';
import { useCompanyOptions } from '@/lib/useCompanyOptions';
import { colors, font, radius, spacing } from '@/theme';
import { BottomSheet } from './BottomSheet';
import { DateField, SelectField } from './fields';
import { Button } from './ui';

export interface CaseSort {
  column: CaseSortColumn;
  ascending: boolean;
}

export const SORT_OPTIONS: { value: string; label: string; sort: CaseSort }[] = [
  { value: 'updated', label: 'Last updated', sort: { column: 'last_updated_at', ascending: false } },
  { value: 'appointment_desc', label: 'Appointment date (newest)', sort: { column: 'appointment_date', ascending: false } },
  { value: 'appointment_asc', label: 'Appointment date (oldest)', sort: { column: 'appointment_date', ascending: true } },
  { value: 'created', label: 'Date added', sort: { column: 'created_at', ascending: false } },
  { value: 'code', label: 'Case code', sort: { column: 'case_code', ascending: true } },
];

export function countFilters(f: CaseFilters): number {
  return Object.values(f).filter((v) => (Array.isArray(v) ? v.length > 0 : !!v)).length;
}

interface CaseFilterSheetProps {
  visible: boolean;
  onClose: () => void;
  filters: CaseFilters;
  sortKey: string;
  onApply: (filters: CaseFilters, sortKey: string) => void;
  showLifecycle?: boolean;
}

/** Mounted only while visible, so its draft state starts from the applied filters each time. */
export function CaseFilterSheet(props: CaseFilterSheetProps) {
  return props.visible ? <FilterForm {...props} /> : null;
}

function FilterForm({ visible, onClose, filters, sortKey, onApply, showLifecycle = true }: CaseFilterSheetProps) {
  const [f, setF] = useState<CaseFilters>(filters);
  const [sort, setSort] = useState(sortKey);
  const companies = useCompanyOptions();

  const set = (patch: Partial<CaseFilters>) => setF((cur) => ({ ...cur, ...patch }));
  const toggleLifecycle = (v: string) => {
    const cur = f.lifecycle ?? [];
    set({ lifecycle: cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v] });
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="Filter & sort"
      scroll
      footer={
        <>
          <Button title="Clear" variant="secondary" style={{ flex: 1 }} onPress={() => onApply({}, 'updated')} />
          <Button title="Apply" icon="checkmark" style={{ flex: 1.4 }} onPress={() => onApply(f, sort)} />
        </>
      }
    >
      <SelectField label="Sort by" value={sort} options={SORT_OPTIONS.map(({ value, label }) => ({ value, label }))} onChange={(v) => setSort(v ?? 'updated')} />
      <SelectField
        label="Company"
        value={f.company_id ?? null}
        options={companies.options}
        loading={companies.isLoading}
        searchable
        allowClear
        placeholder="All companies"
        onChange={(v) => set({ company_id: v ?? undefined })}
      />
      {showLifecycle ? (
        <View style={{ marginBottom: spacing.md }}>
          <Text style={styles.label}>Status</Text>
          <View style={styles.pills}>
            {CASE_LIFECYCLE.map((l) => {
              const on = (f.lifecycle ?? []).includes(l);
              return (
                <Pressable key={l} onPress={() => toggleLifecycle(l)} style={[styles.pill, on && styles.pillOn]} accessibilityRole="checkbox" accessibilityState={{ checked: on }}>
                  <Text style={[styles.pillText, on && { color: colors.onPrimary }]}>{LABELS.lifecycle[l]}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}
      <SelectField
        label="Vakalatnama"
        value={f.vakalatnama_status ?? null}
        options={VAKALATNAMA_STATUS.map((v) => ({ value: v, label: LABELS.vakalatnama[v] }))}
        allowClear
        placeholder="Any"
        onChange={(v) => set({ vakalatnama_status: v ?? undefined })}
      />
      <SelectField
        label="Jawabdawa"
        value={f.jawabdawa_stage ?? null}
        options={JAWABDAWA_STAGE.map((v) => ({ value: v, label: LABELS.jawabdawa[v] }))}
        allowClear
        placeholder="Any"
        onChange={(v) => set({ jawabdawa_stage: v ?? undefined })}
      />
      <SelectField
        label="Registration"
        value={f.registration_status ?? null}
        options={REGISTRATION_STATUS.map((v) => ({ value: v, label: LABELS.registration[v] }))}
        allowClear
        placeholder="Any"
        onChange={(v) => set({ registration_status: v ?? undefined })}
      />
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <View style={{ flex: 1 }}>
          <DateField label="Appointed from" value={f.appointment_from} onChange={(v) => set({ appointment_from: v ?? undefined })} placeholder="Any" />
        </View>
        <View style={{ flex: 1 }}>
          <DateField label="Appointed to" value={f.appointment_to} onChange={(v) => set({ appointment_to: v ?? undefined })} placeholder="Any" />
        </View>
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: font.sm, fontWeight: '600', color: colors.text, marginBottom: 6 },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  pill: { minHeight: 40, paddingHorizontal: spacing.md, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.borderStrong, justifyContent: 'center' },
  pillOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  pillText: { fontSize: font.sm, fontWeight: '600', color: colors.text },
});
