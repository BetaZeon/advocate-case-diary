import { Ionicons } from '@expo/vector-icons';
import { memo, useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useExportReport, useReportData } from '@cms/api';
import { REPORT_LABELS, REPORT_TYPES, formatDate, formatDateTime, type ReportData, type ReportType } from '@cms/shared';
import { showDialog } from '@/components/Dialog';
import { DateField, SelectField } from '@/components/fields';
import { Screen } from '@/components/Screen';
import { Button, Card, InlineError, LoadingView, SectionTitle } from '@/components/ui';
import { errorMessage } from '@/lib/errors';
import { exportedFile, shareFile } from '@/lib/files';
import { useCompanyOptions } from '@/lib/useCompanyOptions';
import { colors, font, lineHeight, radius, spacing, touch } from '@/theme';

const PREVIEW_ROWS = 20;

function cell(v: string | number | null | undefined, type: ReportData['columns'][number]['type']): string {
  if (v == null || v === '') return '—';
  if (type === 'date' && typeof v === 'string') return v.length > 10 ? formatDateTime(v) : formatDate(v);
  return String(v);
}

function Preview({ data }: { data: ReportData }) {
  const [first, ...rest] = data.columns;
  return (
    <>
      <SectionTitle title={`${data.title}: ${data.rows.length} line${data.rows.length === 1 ? '' : 's'}`} />
      {data.rows.length === 0 ? <Text style={styles.muted}>Nothing matches these choices. Try a wider date range or all companies.</Text> : null}
      {data.rows.slice(0, PREVIEW_ROWS).map((r, i) => (
        <Card key={i} style={styles.rowCard}>
          {first ? <Text style={styles.rowTitle}>{cell(r[first.key], first.type)}</Text> : null}
          {rest.map((c) => (
            <View key={c.key} style={styles.kv}>
              <Text style={styles.k}>{c.label}</Text>
              <Text style={styles.v}>
                {cell(r[c.key], c.type)}
              </Text>
            </View>
          ))}
        </Card>
      ))}
      {data.rows.length > PREVIEW_ROWS ? <Text style={styles.muted}>Showing {PREVIEW_ROWS} of {data.rows.length}. Download the file to see all of them.</Text> : null}
    </>
  );
}

const REPORT_HELP: Record<ReportType, string> = {
  total_cases: 'Every case, with its company and current stage.',
  company_wise: 'How many cases each company has given you.',
  vakalatnama_pending: 'Cases still waiting for the Vakalatnama.',
  jawabdawa_pending: 'Jawabdawa sent, waiting for the signed copy.',
  jawabdawa_to_send: 'Jawabdawa ready but not sent yet.',
  registration_pending: 'Cases sent for registration and not back yet.',
  archived_cases: 'Cases you have archived or closed.',
  month_wise_allocation: 'How many cases you received each month.',
  ageing: 'Overdue cases and how many days each has waited.',
};

const ReportChoice = memo(function ReportChoice({ r, selected, onPress, last }: { r: ReportType; selected: boolean; onPress: (r: ReportType) => void; last: boolean }) {
  return (
    <Pressable
      onPress={() => onPress(r)}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={`${REPORT_LABELS[r]}. ${REPORT_HELP[r]}`}
      android_ripple={{ color: 'rgba(15,23,42,0.06)' }}
      style={({ pressed }) => [styles.choice, !last && styles.choiceBorder, selected && { backgroundColor: colors.primarySoft }, pressed && { backgroundColor: colors.neutralBg }]}
    >
      <Ionicons name={selected ? 'radio-button-on' : 'radio-button-off'} size={26} color={selected ? colors.primary : colors.textMuted} />
      <View style={{ flex: 1 }}>
        <Text style={styles.choiceLabel}>{REPORT_LABELS[r]}</Text>
        <Text style={styles.choiceDesc}>{REPORT_HELP[r]}</Text>
      </View>
      {selected ? <Text style={styles.chosen}>Chosen</Text> : null}
    </Pressable>
  );
});

export default function ReportsScreen() {
  const companies = useCompanyOptions();
  const [report, setReport] = useState<ReportType>('total_cases');
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);
  const exp = useExportReport();
  const params = { report, from, to, company_id: companyId };
  const data = useReportData(preview ? params : null);
  const rangeError = from && to && from > to ? 'The “From” date must be on or before the “To” date.' : null;

  const pick = useCallback((r: ReportType) => {
    setReport(r);
    setPreview(false);
  }, []);

  const doExport = (format: 'xlsx' | 'pdf') => {
    exp.mutate(
      { report, format, from: from ?? undefined, to: to ?? undefined, company_id: companyId ?? undefined },
      {
        onSuccess: async (file) => {
          try {
            const f = await exportedFile(file);
            await shareFile(f, file.mimeType, file.fileName);
          } catch (e) {
            showDialog('Could not share the report', errorMessage(e));
          }
        },
      },
    );
  };

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: spacing.lg, paddingBottom: spacing.xxxl }} keyboardShouldPersistTaps="handled">
        <SectionTitle title="1. Choose a report" />
        <View style={styles.group} accessibilityRole="radiogroup">
          {REPORT_TYPES.map((r, i) => (
            <ReportChoice key={r} r={r} selected={r === report} onPress={pick} last={i === REPORT_TYPES.length - 1} />
          ))}
        </View>

        <SectionTitle title="2. Narrow it down (optional)" subtitle="Dates are the appointment dates. Leave empty to include all." />
        <Card>
          <DateField label="From" value={from} onChange={(v) => (setFrom(v), setPreview(false))} placeholder="Any date" />
          <DateField label="To" value={to} onChange={(v) => (setTo(v), setPreview(false))} placeholder="Any date" error={rangeError ?? undefined} />
          <SelectField
            label="Company"
            value={companyId}
            options={companies.options}
            loading={companies.isLoading}
            allowClear
            searchable
            placeholder="All companies"
            onChange={(v) => (setCompanyId(v), setPreview(false))}
          />
        </Card>

        <SectionTitle title="3. Download" subtitle="The file opens in the share menu, so you can save it, print it or send it." />
        <View style={styles.buttons}>
          <Button
            title="Download Excel"
            icon="grid-outline"
            fullWidth
            onPress={() => doExport('xlsx')}
            loading={exp.isPending && exp.variables?.format === 'xlsx'}
            disabled={!!rangeError || exp.isPending}
          />
          <Button
            title="Download PDF"
            icon="document-text-outline"
            variant="secondary"
            fullWidth
            onPress={() => doExport('pdf')}
            loading={exp.isPending && exp.variables?.format === 'pdf'}
            disabled={!!rangeError || exp.isPending}
          />
          <Button
            title={preview ? 'Refresh the list below' : 'Show on this screen'}
            variant="ghost"
            icon="eye-outline"
            fullWidth
            onPress={() => (preview ? void data.refetch() : setPreview(true))}
            disabled={!!rangeError}
          />
        </View>
        <InlineError message={exp.error ? errorMessage(exp.error) : null} />
        {preview ? data.isPending ? <LoadingView label="Preparing the report…" /> : data.isError ? <InlineError message={errorMessage(data.error)} /> : data.data ? <Preview data={data.data} /> : null : null}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  group: { backgroundColor: colors.surface, borderRadius: radius.card, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  choice: { minHeight: touch.row, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  choiceBorder: { borderBottomWidth: 1, borderBottomColor: colors.border },
  choiceLabel: { fontSize: font.bodyLarge, lineHeight: lineHeight.bodyLarge, fontWeight: '600', color: colors.text },
  choiceDesc: { fontSize: font.caption, lineHeight: lineHeight.caption, color: colors.textMuted, marginTop: 2 },
  chosen: { fontSize: font.caption, fontWeight: '700', color: colors.primary },
  buttons: { gap: spacing.md, marginBottom: spacing.md },
  muted: { color: colors.textMuted, fontSize: font.body, marginTop: spacing.sm },
  rowCard: { marginBottom: spacing.sm, padding: spacing.lg },
  rowTitle: { fontSize: font.bodyLarge, fontWeight: '700', color: colors.text, marginBottom: 4 },
  kv: { paddingVertical: 4, borderTopWidth: 1, borderTopColor: colors.border },
  k: { fontSize: font.caption, color: colors.textMuted },
  v: { fontSize: font.body, color: colors.text },
});
