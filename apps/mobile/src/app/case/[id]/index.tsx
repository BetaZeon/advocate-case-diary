import { Ionicons } from '@expo/vector-icons';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useCase, useCaseActivity, type CaseDetail } from '@cms/api';
import { ACTION_LABELS, LABELS, availableActions, formatDate, formatDateTime, formatINR, type CaseAction } from '@cms/shared';
import { Screen } from '@/components/Screen';
import { SegmentedControl } from '@/components/SegmentedControl';
import { Button, Card, Chip, Divider, ErrorState, IconButton, InfoRow, LoadingView, SectionTitle } from '@/components/ui';
import { ActionFormSheet } from '@/features/actions/ActionFormSheet';
import { CaseDocuments } from '@/features/documents/CaseDocuments';
import { snapshotOf, statusChips } from '@/lib/caseStatus';
import { errorMessage } from '@/lib/errors';
import { useIsOnline } from '@/providers/NetworkProvider';
import { colors, font, spacing } from '@/theme';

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
            <View style={styles.timelineDot} />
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
  const online = useIsOnline();
  const q = useCase(id);
  const [tab, setTab] = useState<Tab>(initialTab === 'documents' ? 'documents' : 'overview');
  const [action, setAction] = useState<CaseAction | null>(null);

  const c = q.data;
  const actions = useMemo(() => (c ? availableActions(snapshotOf({ ...c, vakalatnama_status: c.vakalatnama.status, jawabdawa_stage: c.jawabdawa.stage, registration_status: c.registration.status })) : []), [c]);

  if (q.isPending) return <LoadingView />;
  if (q.isError || !c) return <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />;

  const chips = statusChips({
    lifecycle: c.lifecycle,
    vakalatnama_status: c.vakalatnama.status,
    jawabdawa_stage: c.jawabdawa.stage,
    registration_status: c.registration.status,
    close_reason: c.close_reason,
    archive_reason: c.archive_reason,
  });
  const inactive = c.lifecycle === 'archived' || c.lifecycle === 'closed';
  const primary = actions.filter((a) => !DANGER_ACTIONS.has(a));
  const secondary = actions.filter((a) => DANGER_ACTIONS.has(a));

  return (
    <Screen>
      <Stack.Screen
        options={{
          title: c.case_code,
          headerRight: () => (
            <IconButton icon="create-outline" label="Edit case" color={colors.onPrimary} disabled={!online} onPress={() => router.push({ pathname: '/case/[id]/edit', params: { id: c.id } })} />
          ),
        }}
      />
      <ScrollView
        contentContainerStyle={{ paddingBottom: spacing.xxl }}
        refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} colors={[colors.primary]} />}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.header}>
          <Text style={styles.title} selectable>
            {c.case_title}
          </Text>
          <Text style={styles.subtitle}>
            {c.claimant_name}
            {c.opposite_party_name ? ` vs ${c.opposite_party_name}` : ''}
          </Text>
          <View style={styles.chips}>
            {chips.map((ch) => (
              <Chip key={ch.key} label={ch.label} tone={ch.tone} />
            ))}
            {c.company?.status === 'inactive' ? <Chip label="Company inactive" tone="warning" icon="warning-outline" /> : null}
          </View>
          {actions.length > 0 ? (
            <View style={styles.actions}>
              {primary.map((a) => (
                <Button key={a} title={ACTION_LABELS[a]} icon="checkmark-circle-outline" onPress={() => setAction(a)} disabled={!online} compact style={{ flexGrow: 1 }} />
              ))}
              {secondary.map((a) => (
                <Button key={a} title={ACTION_LABELS[a]} variant="secondary" onPress={() => setAction(a)} disabled={!online} compact style={{ flexGrow: 1 }} />
              ))}
            </View>
          ) : null}
          {inactive ? (
            <View style={styles.inactiveNote}>
              <Ionicons name="archive-outline" size={16} color={colors.textMuted} />
              <Text style={styles.meta}>This case is {LABELS.lifecycle[c.lifecycle].toLowerCase()} — restore it to continue work.</Text>
            </View>
          ) : null}
        </View>

        <SegmentedControl<Tab>
          segments={[
            { key: 'overview', label: 'Overview' },
            { key: 'tracking', label: 'Tracking' },
            { key: 'documents', label: 'Documents' },
            { key: 'activity', label: 'Activity' },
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
  header: { padding: spacing.lg, backgroundColor: colors.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border, gap: spacing.xs },
  title: { fontSize: font.xl, fontWeight: '700', color: colors.text },
  subtitle: { fontSize: font.md, color: colors.textMuted },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: spacing.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.md },
  inactiveNote: { flexDirection: 'row', gap: 6, alignItems: 'center', marginTop: spacing.sm },
  meta: { fontSize: font.xs, color: colors.textMuted, marginTop: spacing.md, flexShrink: 1 },
  noteLabel: { fontSize: font.xs, color: colors.textMuted, fontWeight: '700', marginTop: spacing.sm },
  note: { fontSize: font.md, color: colors.text, marginTop: 2, lineHeight: 21 },
  timelineRow: { flexDirection: 'row', gap: spacing.md },
  timelineRail: { width: 12, alignItems: 'center' },
  timelineDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.primary, marginTop: 5 },
  timelineLine: { flex: 1, width: 2, backgroundColor: colors.border, marginTop: 2 },
  timelineText: { fontSize: font.md, color: colors.text },
  timelineTime: { fontSize: font.xs, color: colors.textMuted, marginTop: 2 },
});
