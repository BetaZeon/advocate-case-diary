import { Ionicons } from '@expo/vector-icons';
import { router, type Href } from 'expo-router';
import { memo, useCallback, useRef } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from 'react-native';
import { useDashboard, useProfile } from '@cms/api';
import { QUEUE_LABELS, formatDate, formatDateTime, type CaseListItem, type QueueKey } from '@cms/shared';
import { BackupWarningCard } from '@/components/BackupWarningCard';
import { Screen } from '@/components/Screen';
import { Button, Card, Chip, EmptyState, ErrorState, LoadingView, SectionTitle, type IconName } from '@/components/ui';
import { daysLabel } from '@/lib/caseStatus';
import { confirmLoadSampleData } from '@/features/sample/sampleData';
import { errorMessage } from '@/lib/errors';
import { usePortal } from '@/webPortal';
import { colors, font, radius, spacing } from '@/theme';

type CountKey = 'active' | 'my_allocated' | 'vakalatnama_pending' | 'jawabdawa_to_send' | 'jawabdawa_pending' | 'registration_pending' | 'archived' | 'overdue';

const CARDS: { key: CountKey; label: string; icon: IconName; href: Href | null; tone?: 'danger' }[] = [
  { key: 'my_allocated', label: 'My Allocated', icon: 'briefcase-outline', href: { pathname: '/queues', params: { queue: 'my_allocated' } } },
  { key: 'vakalatnama_pending', label: 'Vakalatnama Pending', icon: 'document-text-outline', href: { pathname: '/queues', params: { queue: 'vakalatnama_pending' } } },
  { key: 'jawabdawa_to_send', label: 'Jawabdawa To Send', icon: 'paper-plane-outline', href: { pathname: '/queues', params: { queue: 'jawabdawa_to_send' } } },
  { key: 'jawabdawa_pending', label: 'Jawabdawa Pending', icon: 'hourglass-outline', href: { pathname: '/queues', params: { queue: 'jawabdawa_pending' } } },
  { key: 'registration_pending', label: 'Registration Pending', icon: 'git-branch-outline', href: { pathname: '/queues', params: { queue: 'registration_pending' } } },
  { key: 'overdue', label: 'Overdue', icon: 'alert-circle-outline', href: null, tone: 'danger' },
  { key: 'active', label: 'Active Cases', icon: 'folder-open-outline', href: '/cases' },
  { key: 'archived', label: 'Archived / Closed', icon: 'archive-outline', href: '/archived' },
];

const CountCard = memo(function CountCard({ label, value, icon, onPress, danger }: { label: string; value: number; icon: IconName; onPress: () => void; danger?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${value}`}
      onPress={onPress}
      android_ripple={{ color: 'rgba(0,0,0,0.05)' }}
      style={({ pressed }) => [styles.countCard, danger && value > 0 && styles.countDanger, pressed && { opacity: 0.9 }]}
    >
      <Ionicons name={icon} size={20} color={danger && value > 0 ? colors.danger : colors.primary} />
      <Text style={[styles.countValue, danger && value > 0 && { color: colors.danger }]}>{value}</Text>
      <Text style={styles.countLabel} numberOfLines={2}>
        {label}
      </Text>
    </Pressable>
  );
});

function CaseLine({ c, right }: { c: Pick<CaseListItem, 'id' | 'case_code' | 'case_title' | 'company_name'>; right?: React.ReactNode }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push({ pathname: '/case/[id]', params: { id: c.id } })}
      style={({ pressed }) => [styles.line, pressed && { backgroundColor: colors.neutralBg }]}
    >
      <View style={{ flex: 1 }}>
        <Text style={styles.lineCode}>{c.case_code}</Text>
        <Text style={styles.lineTitle} numberOfLines={1}>
          {c.case_title}
        </Text>
        <Text style={styles.lineMeta} numberOfLines={1}>
          {c.company_name}
        </Text>
      </View>
      {right}
      <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
    </Pressable>
  );
}

export default function DashboardScreen() {
  const dash = useDashboard();
  const profile = useProfile();
  const portal = usePortal();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const overdueY = useRef(0);
  const onRefresh = useCallback(() => {
    void dash.refetch();
  }, [dash]);

  if (dash.isPending) return <LoadingView label="Loading dashboard…" />;
  if (dash.isError && !dash.data) return <ErrorState message={errorMessage(dash.error)} onRetry={onRefresh} />;
  const d = dash.data;
  if (!d) return null;

  return (
    <Screen>
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={dash.isRefetching} onRefresh={onRefresh} colors={[colors.primary]} />}
      >
        <View style={styles.hello}>
          <View style={{ flex: 1 }}>
            <Text style={styles.helloText}>Welcome{profile.data?.full_name ? `, ${profile.data.full_name}` : ''}</Text>
            <Text style={styles.helloSub}>
              {d.counts.total} cases · {d.counts.unread_notifications} unread notifications
            </Text>
          </View>
          <Button title="New case" icon="add" compact onPress={() => router.push('/case/new')} />
        </View>

        <View style={styles.grid}>
          {CARDS.map((c) => (
            <CountCard key={c.key} label={c.label} value={d.counts[c.key]} icon={c.icon} danger={c.tone === 'danger'} onPress={() => (c.href ? router.push(c.href) : scrollRef.current?.scrollTo({ y: overdueY.current, animated: true }))} />
          ))}
        </View>
        {d.counts.registration_awaiting_decision > 0 ? (
          <Card onPress={() => router.push({ pathname: '/queues', params: { queue: 'registration_pending' } })} style={styles.notice}>
            <Ionicons name="help-circle-outline" size={20} color={colors.warning} />
            <Text style={styles.noticeText}>
              {d.counts.registration_awaiting_decision} registered case{d.counts.registration_awaiting_decision > 1 ? 's' : ''} awaiting your decision
            </Text>
            <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
          </Card>
        ) : null}

        <BackupWarningCard />

        {d.counts.total === 0 ? (
          <Card onPress={() => confirmLoadSampleData()} style={styles.notice}>
            <Ionicons name="flask-outline" size={20} color={colors.info} />
            <Text style={[styles.noticeText, { color: colors.info }]}>New here? Load sample data to try the app.</Text>
            <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
          </Card>
        ) : null}

        <Card onPress={() => router.push('/web-portal')} style={[styles.notice, portal.running ? styles.portalOn : styles.portalOff]}>
          <Ionicons name={portal.running ? 'wifi' : 'laptop-outline'} size={22} color={portal.running ? colors.success : colors.primary} />
          <View style={{ flex: 1 }}>
            <Text style={[styles.noticeText, { color: portal.running ? colors.success : colors.primary }]}>
              {portal.running ? 'Web portal is running' : 'Open on a laptop'}
            </Text>
            <Text style={styles.lineMeta}>
              {portal.running && portal.addresses[0] && portal.port
                ? `http://${portal.addresses[0].ip}:${portal.port}`
                : 'Serve the web portal from this phone over Wi-Fi or hotspot'}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
        </Card>

        <View onLayout={(e) => (overdueY.current = e.nativeEvent.layout.y)}>
          <SectionTitle title={`Overdue (${d.overdue.length})`} />
        </View>
        <Card style={styles.listCard}>
          {d.overdue.length === 0 ? (
            <Text style={styles.emptyLine}>Nothing overdue. </Text>
          ) : (
            d.overdue.map((c) => (
              <CaseLine
                key={`${c.queue}-${c.id}`}
                c={c}
                right={
                  <View style={{ alignItems: 'flex-end', gap: 4 }}>
                    <Chip label={daysLabel(c.days_pending) ?? ''} tone="danger" />
                    <Text style={styles.lineMeta}>{QUEUE_LABELS[c.queue as QueueKey]}</Text>
                  </View>
                }
              />
            ))
          )}
        </Card>

        <SectionTitle title="Recently added" />
        <Card style={styles.listCard}>
          {d.recent_added.length === 0 ? (
            <EmptyState title="No cases yet" message="Add your first case to get started." />
          ) : (
            d.recent_added.map((c) => <CaseLine key={c.id} c={c} right={<Text style={styles.lineMeta}>{formatDate(c.created_at)}</Text>} />)
          )}
        </Card>

        <SectionTitle title="Recently updated" />
        <Card style={styles.listCard}>
          {d.recent_updated.length === 0 ? (
            <Text style={styles.emptyLine}>No recent updates.</Text>
          ) : (
            d.recent_updated.map((c) => <CaseLine key={c.id} c={c} right={<Text style={styles.lineMeta}>{formatDate(c.last_updated_at)}</Text>} />)
          )}
        </Card>

        <SectionTitle title="Recent documents" />
        <Card style={styles.listCard}>
          {d.recent_documents.length === 0 ? (
            <Text style={styles.emptyLine}>No documents uploaded yet.</Text>
          ) : (
            d.recent_documents.map((doc) => (
              <Pressable
                key={doc.id}
                onPress={() => router.push({ pathname: '/case/[id]', params: { id: doc.case_id, tab: 'documents' } })}
                style={({ pressed }) => [styles.line, pressed && { backgroundColor: colors.neutralBg }]}
              >
                <Ionicons name="document-attach-outline" size={22} color={colors.primary} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.lineTitle} numberOfLines={1}>
                    {doc.file_name}
                  </Text>
                  <Text style={styles.lineMeta} numberOfLines={1}>
                    {doc.case_code} · {doc.category_name} · {formatDateTime(doc.uploaded_at)}
                  </Text>
                </View>
              </Pressable>
            ))
          )}
        </Card>

        {d.company_distribution.length > 0 ? (
          <>
            <SectionTitle title="Company-wise" />
            <Card style={styles.listCard}>
              {d.company_distribution.map((c) => (
                <View key={c.company_id} style={styles.distRow}>
                  <Text style={[styles.lineTitle, { flex: 1 }]} numberOfLines={1}>
                    {c.company_name}
                  </Text>
                  <Text style={styles.lineMeta}>
                    {c.active} active / {c.total}
                  </Text>
                </View>
              ))}
            </Card>
          </>
        ) : null}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: spacing.lg, paddingBottom: spacing.xxl },
  hello: { flexDirection: 'row', alignItems: 'center', marginBottom: spacing.md, gap: spacing.md },
  helloText: { fontSize: font.xl, fontWeight: '700', color: colors.text },
  helloSub: { fontSize: font.sm, color: colors.textMuted, marginTop: 2 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  countCard: {
    width: '48.5%',
    minHeight: 104,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: spacing.md,
    gap: 2,
  },
  countDanger: { borderColor: colors.danger, backgroundColor: colors.dangerBg },
  countValue: { fontSize: font.xxl, fontWeight: '800', color: colors.text, marginTop: 4 },
  countLabel: { fontSize: font.sm, color: colors.textMuted, fontWeight: '600' },
  notice: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.md, backgroundColor: colors.warningBg, borderColor: colors.warning },
  noticeText: { flex: 1, color: colors.warning, fontWeight: '600' },
  portalOn: { backgroundColor: colors.successBg, borderColor: colors.success },
  portalOff: { backgroundColor: colors.primaryLight, borderColor: colors.border },
  listCard: { padding: 0, overflow: 'hidden' },
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, minHeight: 56, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  lineCode: { fontSize: font.xs, fontWeight: '700', color: colors.primary },
  lineTitle: { fontSize: font.md, fontWeight: '600', color: colors.text },
  lineMeta: { fontSize: font.xs, color: colors.textMuted },
  emptyLine: { padding: spacing.lg, color: colors.textMuted },
  distRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.lg, paddingVertical: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
});
