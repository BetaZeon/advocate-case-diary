import { Ionicons } from '@expo/vector-icons';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useCase, useCaseActivity, type CaseDetail } from '@cms/api';
import { ACTION_LABELS, LABELS, availableActions, formatDate, formatDateTime, formatINR, type CaseAction } from '@cms/shared';
import { Screen } from '@/components/Screen';
import { SegmentedControl } from '@/components/SegmentedControl';
import { Button, Card, Chip, Divider, ErrorState, HeaderButton, InfoRow, LoadingView, SectionTitle } from '@/components/ui';
import { ActionFormSheet } from '@/features/actions/ActionFormSheet';
import { CaseDocuments } from '@/features/documents/CaseDocuments';
import { currentStageText, snapshotOf, statusChips } from '@/lib/caseStatus';
import { errorMessage } from '@/lib/errors';
import { colors, font, lineHeight, radius, spacing } from '@/theme';

type Tab = 'overview' | 'tracking' | 'documents' | 'activity';

const DANGER_ACTIONS: ReadonlySet<CaseAction> = new Set(['archive_case', 'close_case', 'assign_to_other_advocate']);

function Overview({ c }: { c: CaseDetail }) {
  return (
    <>
      <SectionTitle title="Appointment" />
      <Card>
        <InfoRow label="Company" value={c.company?.name} />
        <InfoRow label="Appointment date" value={formatDate(c.appointment_date)} />
        <InfoRow label="Appointment ref no." value={c.appointment_ref_no} />
      </Card>
      <SectionTitle title="Case" />
      <Card>
        <InfoRow label="Case number" value={c.case_number} />
        <InfoRow label="Case type" value={c.case_type} />
        <InfoRow label="Court" value={c.court_name} />
        <InfoRow label="District" value={c.district} />
        <InfoRow label="State" value={c.state} />
      </Card>
      <SectionTitle title="Parties" />
      <Card>
        <InfoRow label="Claimant" value={c.claimant_name} />
        <InfoRow label="Opposite party" value={c.opposite_party_name} />
      </Card>
      <SectionTitle title="Insurance / claim" />
      <Card>
        <InfoRow label="Insurance company" value={c.insurance_company} />
        <InfoRow label="Policy number" value={c.policy_number} />
        <InfoRow label="Claim number" value={c.claim_number} />
        <InfoRow label="Accident date" value={c.accident_date ? formatDate(c.accident_date) : null} />
        <InfoRow label="Vehicle reg. no." value={c.vehicle_reg_no} />
        <InfoRow label="Claim amount" value={c.claim_amount != null ? formatINR(c.claim_amount) : null} />
      </Card>
      {c.description || c.remarks || c.status_note ? (
        <>
          <SectionTitle title="Notes" />
          <Card>
            {c.description ? (
              <>
                <Text style={styles.noteLabel}>Description</Text>
                <Text style={styles.note} selectable>
                  {c.description}
                </Text>
              </>
            ) : null}
            {c.remarks ? (
              <>
                <Text style={styles.noteLabel}>Remarks</Text>
                <Text style={styles.note} selectable>
                  {c.remarks}
                </Text>
              </>
            ) : null}
            {c.status_note ? (
              <>
                <Text style={styles.noteLabel}>Status note</Text>
                <Text style={styles.note}>{c.status_note}</Text>
              </>
            ) : null}
          </Card>
        </>
      ) : null}
      <Text style={styles.meta}>
        Added {formatDateTime(c.created_at)} · Updated {formatDateTime(c.updated_at)}
      </Text>
    </>
  );
}

function Tracking({ c }: { c: CaseDetail }) {
  const v = c.vakalatnama;
  const j = c.jawabdawa;
  const r = c.registration;
  return (
    <>
      <SectionTitle title="Vakalatnama" right={<Chip label={LABELS.vakalatnama[v.status]} tone={v.status === 'received' ? 'success' : 'warning'} />} />
      <Card>
        <InfoRow label="Received on" value={v.received_at ? formatDateTime(v.received_at) : null} />
        <InfoRow label="Courier" value={[v.courier_name, v.courier_ref].filter(Boolean).join(' · ')} />
        <InfoRow label="Remarks" value={v.remarks} />
      </Card>
      <SectionTitle title="Jawabdawa (written statement)" right={<Chip label={LABELS.jawabdawa[j.stage]} tone={j.stage === 'signed_received' ? 'success' : 'info'} />} />
      <Card>
        <InfoRow label="Prepared on" value={j.prepared_at ? formatDateTime(j.prepared_at) : null} />
        <InfoRow label="Sent to company" value={j.sent_at ? formatDateTime(j.sent_at) : null} />
        <InfoRow label="Sent via" value={[j.sent_courier_name, j.sent_courier_ref].filter(Boolean).join(' · ')} />
        <Divider />
        <InfoRow label="Signed copy received" value={j.received_at ? formatDateTime(j.received_at) : null} />
        <InfoRow label="Received via" value={[j.received_courier_name, j.received_courier_ref].filter(Boolean).join(' · ')} />
        <InfoRow label="Remarks" value={j.remarks} />
      </Card>
      <SectionTitle title="Registration" right={<Chip label={LABELS.registration[r.status]} tone="info" />} />
      <Card>
        <InfoRow label="Sent on" value={r.sent_at ? formatDateTime(r.sent_at) : null} />
        <InfoRow label="Received on" value={r.received_at ? formatDateTime(r.received_at) : null} />
        <InfoRow label="Decided on" value={r.decided_at ? formatDateTime(r.decided_at) : null} />
        <InfoRow label="Decision note" value={r.decision_note} />
        <InfoRow label="Remarks" value={r.remarks} />
      </Card>
    </>
  );
}

function Activity({ caseId }: { caseId: string }) {
  const q = useCaseActivity(caseId);
  if (q.isPending) return <LoadingView />;
  if (q.isError) return <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />;
  if (!q.data.length) return <Text style={styles.meta}>No activity yet.</Text>;
  return (
    <Card style={{ marginTop: spacing.md }}>
      {q.data.map((a, i) => (
        <View key={a.id} style={styles.timelineRow}>
          <View style={styles.timelineRail}>
            {a.event_type === 'email_prepared' ? (
              <View style={styles.timelineIcon} accessibilityLabel="Email">
                <Ionicons name="mail-outline" size={16} color={colors.primary} />
              </View>
            ) : (
              <View style={styles.timelineDot} />
            )}
            {i < q.data.length - 1 ? <View style={styles.timelineLine} /> : null}
          </View>
          <View style={{ flex: 1, paddingBottom: spacing.md }}>
            <Text style={styles.timelineText}>{a.description}</Text>
            <Text style={styles.timelineTime}>{formatDateTime(a.occurred_at)}</Text>
          </View>
        </View>
      ))}
    </Card>
  );
}

export default function CaseDetailScreen() {
  const { id, tab: initialTab } = useLocalSearchParams<{ id: string; tab?: string }>();
  const q = useCase(id);
  const [tab, setTab] = useState<Tab>(initialTab === 'documents' ? 'documents' : 'overview');
  const [action, setAction] = useState<CaseAction | null>(null);
  const [moreActions, setMoreActions] = useState(false);

  const c = q.data;
  const actions = useMemo(() => (c ? availableActions(snapshotOf({ ...c, vakalatnama_status: c.vakalatnama.status, jawabdawa_stage: c.jawabdawa.stage, registration_status: c.registration.status })) : []), [c]);

  if (q.isPending) return <LoadingView label="Loading case…" />;
  if (q.isError || !c) return <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />;

  const chips = statusChips({
    lifecycle: c.lifecycle,
    vakalatnama_status: c.vakalatnama.status,
    jawabdawa_stage: c.jawabdawa.stage,
    registration_status: c.registration.status,
    close_reason: c.close_reason,
    archive_reason: c.archive_reason,
  });
  const primary = actions.filter((a) => !DANGER_ACTIONS.has(a));
  const secondary = actions.filter((a) => DANGER_ACTIONS.has(a));

  return (
    <Screen>
      <Stack.Screen
        options={{
          title: c.case_code,
          headerRight: () => (
            <HeaderButton icon="create-outline" label="Edit" onPress={() => router.push({ pathname: '/case/[id]/edit', params: { id: c.id } })} />
          ),
        }}
      />
      <ScrollView
        contentContainerStyle={{ paddingBottom: spacing.xxl }}
        refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} colors={[colors.primary]} />}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.header}>
          <Text style={styles.title} selectable accessibilityRole="header">
            {c.case_title}
          </Text>
          <Text style={styles.subtitle}>
            {c.case_code}
            {c.company?.name ? ` · ${c.company.name}` : ''}
          </Text>
          <Text style={styles.subtitle}>
            {c.claimant_name}
            {c.opposite_party_name ? ` vs ${c.opposite_party_name}` : ''}
          </Text>
          <View style={styles.stage} testID="current-stage">
            <Text style={styles.stageLabel}>Current stage</Text>
            <Text style={styles.stageText}>{currentStageText({ ...c, vakalatnama_status: c.vakalatnama.status, jawabdawa_stage: c.jawabdawa.stage, registration_status: c.registration.status })}</Text>
          </View>
          <View style={styles.chips}>
            {chips.map((ch) => (
              <Chip key={ch.key} label={ch.label} tone={ch.tone} />
            ))}
            {c.company?.status === 'inactive' ? <Chip label="Company inactive" tone="warning" icon="warning-outline" /> : null}
          </View>
          {actions.length > 0 ? (
            <View style={styles.actions}>
              {primary.map((a, i) => (
                <Button
                  key={a}
                  title={ACTION_LABELS[a]}
                  icon="checkmark-circle-outline"
                  variant={i === 0 ? 'primary' : 'secondary'}
                  fullWidth
                  onPress={() => setAction(a)}
                />
              ))}
              {secondary.length > 0 ? (
                primary.length === 0 || moreActions ? (
                  secondary.map((a) => <Button key={a} title={ACTION_LABELS[a]} variant="secondary" destructive={a !== 'assign_to_other_advocate'} fullWidth onPress={() => setAction(a)} />)
                ) : (
                  <Button title="More options" icon="chevron-down" variant="ghost" fullWidth onPress={() => setMoreActions(true)} />
                )
              ) : null}
            </View>
          ) : null}
          {c.lifecycle === 'allocated' && c.jawabdawa.stage === 'sent_to_company' ? (
            <Button
              title="Email reminder for this case"
              icon="mail-outline"
              variant="secondary"
              fullWidth
              accessibilityHint="Write an email asking the company to send back the signed WS"
              onPress={() => router.push({ pathname: '/email/compose', params: { company_id: c.company_id, case_ids: c.id } })}
              style={{ marginTop: actions.length > 0 ? spacing.sm : spacing.lg }}
            />
          ) : null}
        </View>

        <SegmentedControl<Tab>
          segments={[
            { key: 'overview', label: 'Overview' },
            { key: 'tracking', label: 'Progress' },
            { key: 'documents', label: 'Documents' },
            { key: 'activity', label: 'History' },
          ]}
          value={tab}
          onChange={setTab}
        />
        <View style={{ paddingHorizontal: spacing.lg }}>
          {tab === 'overview' ? <Overview c={c} /> : null}
          {tab === 'tracking' ? <Tracking c={c} /> : null}
          {tab === 'documents' ? (
            <View style={{ marginTop: spacing.md }}>
              <CaseDocuments caseId={c.id} caseLabel={c.case_code} />
            </View>
          ) : null}
          {tab === 'activity' ? <Activity caseId={c.id} /> : null}
        </View>
      </ScrollView>
      <ActionFormSheet target={{ id: c.id, case_code: c.case_code, case_title: c.case_title }} action={action} onClose={() => setAction(null)} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { margin: spacing.lg, marginBottom: spacing.sm, padding: spacing.lg, backgroundColor: colors.surface, borderRadius: radius.card, borderWidth: 1, borderColor: colors.border, gap: spacing.xs },
  title: { fontSize: font.title, lineHeight: lineHeight.title, fontWeight: '700', color: colors.text },
  subtitle: { fontSize: font.body, color: colors.textSecondary },
  stage: { marginTop: spacing.md, padding: spacing.md, borderRadius: radius.button, backgroundColor: colors.primarySoft },
  stageLabel: { fontSize: font.caption, fontWeight: '600', color: colors.textSecondary },
  stageText: { fontSize: font.bodyLarge, lineHeight: lineHeight.bodyLarge, fontWeight: '600', color: colors.text, marginTop: 2 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm },
  actions: { gap: spacing.sm, marginTop: spacing.lg },
  meta: { fontSize: font.caption, color: colors.textMuted, marginTop: spacing.md, flexShrink: 1 },
  noteLabel: { fontSize: font.caption, color: colors.textMuted, fontWeight: '700', marginTop: spacing.sm },
  note: { fontSize: font.body, color: colors.text, marginTop: 2, lineHeight: lineHeight.body },
  timelineRow: { flexDirection: 'row', gap: spacing.md },
  timelineRail: { width: 28, alignItems: 'center' },
  timelineIcon: { width: 28, height: 28, borderRadius: 14, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  timelineDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.primary, marginTop: 5 },
  timelineLine: { flex: 1, width: 2, backgroundColor: colors.border, marginTop: 2 },
  timelineText: { fontSize: font.md, color: colors.text },
  timelineTime: { fontSize: font.caption, color: colors.textMuted, marginTop: 2 },
});
