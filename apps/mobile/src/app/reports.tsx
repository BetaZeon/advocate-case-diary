import { useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useExportReport, useReportData } from '@cms/api';
import { REPORT_LABELS, REPORT_TYPES, formatDate, formatDateTime, type ReportData, type ReportType } from '@cms/shared';
import { DateField, SelectField } from '@/components/fields';
import { Screen } from '@/components/Screen';
import { Button, Card, InlineError, LoadingView, SectionTitle } from '@/components/ui';
import { errorMessage } from '@/lib/errors';
import { shareFile, writeExport } from '@/lib/files';
import { useCompanyOptions } from '@/lib/useCompanyOptions';
import { useIsOnline } from '@/providers/NetworkProvider';
import { colors, font, spacing } from '@/theme';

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
      <SectionTitle title={`${data.title} · ${data.rows.length} row${data.rows.length === 1 ? '' : 's'}`} />
      {data.rows.length === 0 ? <Text style={styles.muted}>No rows for these filters.</Text> : null}
      {data.rows.slice(0, PREVIEW_ROWS).map((r, i) => (
        <Card key={i} style={styles.rowCard}>
          {first ? <Text style={styles.rowTitle}>{cell(r[first.key], first.type)}</Text> : null}
          {rest.map((c) => (
            <View key={c.key} style={styles.kv}>
              <Text style={styles.k}>{c.label}</Text>
              <Text style={styles.v} numberOfLines={2}>
                {cell(r[c.key], c.type)}
              </Text>
            </View>
          ))}
        </Card>
      ))}
      {data.rows.length > PREVIEW_ROWS ? <Text style={styles.muted}>Showing {PREVIEW_ROWS} of {data.rows.length}. Export for the full report.</Text> : null}
    </>
  );
}

export default function ReportsScreen() {
  const online = useIsOnline();
  const companies = useCompanyOptions();
  const [report, setReport] = useState<ReportType>('total_cases');
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);
  const exp = useExportReport();
  const params = { report, from, to, company_id: companyId };
  const data = useReportData(preview ? params : null);
  const rangeError = from && to && from > to ? '"From" must be before "To"' : null;

  const doExport = (format: 'xlsx' | 'pdf') => {
    exp.mutate(
      { report, format, from: from ?? undefined, to: to ?? undefined, company_id: companyId ?? undefined },
      {
        onSuccess: async (file) => {
          try {
            const f = await writeExport(file);
            await shareFile(f, file.mimeType, file.fileName);
          } catch (e) {
            Alert.alert('Could not share the report', errorMessage(e));
          }
        },
      },
    );
  };

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: spacing.lg, paddingBottom: spacing.xxl }} keyboardShouldPersistTaps="handled">
        <Card>
          <SelectField
            label="Report"
            value={report}
            options={REPORT_TYPES.map((r) => ({ value: r, label: REPORT_LABELS[r] }))}
            onChange={(v) => {
              if (v) setReport(v as ReportType);
              setPreview(false);
            }}
          />
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <View style={{ flex: 1 }}>
              <DateField label="From" value={from} onChange={(v) => (setFrom(v), setPreview(false))} placeholder="Any" />
            </View>
            <View style={{ flex: 1 }}>
              <DateField label="To" value={to} onChange={(v) => (setTo(v), setPreview(false))} placeholder="Any" error={rangeError ?? undefined} />
            </View>
          </View>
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
          <Text style={styles.muted}>Date range filters by appointment date.</Text>
        </Card>
        <View style={styles.buttons}>
          <Button title="Export Excel" icon="grid-outline" onPress={() => doExport('xlsx')} loading={exp.isPending && exp.variables?.format === 'xlsx'} disabled={!online || !!rangeError || exp.isPending} style={{ flex: 1 }} />
          <Button title="Export PDF" icon="document-text-outline" onPress={() => doExport('pdf')} loading={exp.isPending && exp.variables?.format === 'pdf'} disabled={!online || !!rangeError || exp.isPending} style={{ flex: 1 }} />
        </View>
        <Button title={preview ? 'Refresh preview' : 'Preview on screen'} variant="secondary" icon="eye-outline" onPress={() => (preview ? void data.refetch() : setPreview(true))} disabled={!online || !!rangeError} />
        <InlineError message={exp.error ? errorMessage(exp.error) : null} />
        {preview ? data.isPending ? <LoadingView /> : data.isError ? <InlineError message={errorMessage(data.error)} /> : data.data ? <Preview data={data.data} /> : null : null}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  buttons: { flexDirection: 'row', gap: spacing.sm, marginVertical: spacing.md },
  muted: { color: colors.textMuted, fontSize: font.sm, marginTop: spacing.sm },
  rowCard: { marginBottom: spacing.sm, padding: spacing.md },
  rowTitle: { fontSize: font.md, fontWeight: '700', color: colors.text, marginBottom: 4 },
  kv: { flexDirection: 'row', gap: spacing.sm, paddingVertical: 2 },
  k: { flex: 1, fontSize: font.xs, color: colors.textMuted },
  v: { flex: 1.4, fontSize: font.sm, color: colors.text, textAlign: 'right' },
});
