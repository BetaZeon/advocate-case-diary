import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { memo, useCallback, useRef } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from 'react-native';
import { useDashboard, useProfile } from '@cms/api';
import { QUEUE_DESCRIPTIONS, QUEUE_LABELS, formatDate, type CaseListItem, type QueueKey } from '@cms/shared';
import { useBackupStatusSync } from '@/backup/statusSync';
import { BackupWarningCard } from '@/components/BackupWarningCard';
import { KpiCards } from '@/components/KpiCards';
import { Screen } from '@/components/Screen';
import { Button, Chip, ErrorState, LoadingView, Notice, SectionTitle, type IconName } from '@/components/ui';
import { daysLabel } from '@/lib/caseStatus';
import { confirmLoadSampleData } from '@/features/sample/sampleData';
import { errorMessage } from '@/lib/errors';
import { usePortal } from '@/webPortal';
import { colors, font, lineHeight, radius, spacing, touch } from '@/theme';

type WorkQueue = Exclude<QueueKey, 'archived'>;
const WORK: { key: WorkQueue; icon: IconName }[] = [
  { key: 'vakalatnama_pending', icon: 'document-text-outline' },
  { key: 'jawabdawa_to_send', icon: 'paper-plane-outline' },
  { key: 'jawabdawa_pending', icon: 'hourglass-outline' },
  { key: 'registration_pending', icon: 'git-branch-outline' },
  { key: 'my_allocated', icon: 'briefcase-outline' },
];

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function greeting(d: Date) {
  const h = d.getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

const QueueRow = memo(function QueueRow({ queue, icon, count, overdue }: { queue: WorkQueue; icon: IconName; count: number; overdue: number }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${QUEUE_LABELS[queue]}: ${count} case${count === 1 ? '' : 's'}${overdue ? `, ${overdue} overdue` : ''}. ${QUEUE_DESCRIPTIONS[queue]}`}
      onPress={() => router.push({ pathname: '/queues', params: { queue } })}
      android_ripple={{ color: 'rgba(15,23,42,0.06)' }}
      style={({ pressed }) => [styles.queueRow, pressed && { backgroundColor: colors.neutralBg }]}
    >
      <View style={styles.queueIcon}>
        <Ionicons name={icon} size={24} color={colors.primary} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={styles.queueLabel}>{QUEUE_LABELS[queue]}</Text>
        <Text style={styles.queueDesc}>{QUEUE_DESCRIPTIONS[queue]}</Text>
        {overdue > 0 ? <Chip label={`${overdue} overdue`} tone="danger" style={{ marginTop: spacing.xs }} /> : null}
      </View>
      <Text style={styles.queueCount}>{count}</Text>
      <Ionicons name="chevron-forward" size={22} color={colors.textMuted} />
    </Pressable>
  );
});

function CaseLine({ c, right, last }: { c: Pick<CaseListItem, 'id' | 'case_code' | 'case_title' | 'company_name'>; right?: React.ReactNode; last?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Case ${c.case_code}, ${c.case_title}`}
      onPress={() => router.push({ pathname: '/case/[id]', params: { id: c.id } })}
      style={({ pressed }) => [styles.line, !last && styles.lineBorder, pressed && { backgroundColor: colors.neutralBg }]}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.lineTitle} numberOfLines={2}>
          {c.case_title}
        </Text>
        <Text style={styles.lineMeta}>
          {c.case_code} · {c.company_name}
        </Text>
        {right}
      </View>
      <Ionicons name="chevron-forward" size={22} color={colors.textMuted} />
    </Pressable>
  );
}

export default function HomeScreen() {
  const dash = useDashboard();
  const profile = useProfile();
  const portal = usePortal();
  useBackupStatusSync(); // tells the web portal whether this phone is backed up
  const scrollRef = useRef<ScrollViewInstance>(null);
  const overdueY = useRef(0);
  const onRefresh = useCallback(() => {
    void dash.refetch();
  }, [dash]);

  if (dash.isPending) return <LoadingView label="Loading your cases…" />;
  if (dash.isError && !dash.data) return <ErrorState message={errorMessage(dash.error)} onRetry={onRefresh} />;
  const d = dash.data;
  if (!d) return null;

  const now = new Date();
  const name = profile.data?.full_name?.trim();
  const overdueByQueue = d.overdue.reduce<Partial<Record<QueueKey, number>>>((m, c) => ((m[c.queue] = (m[c.queue] ?? 0) + 1), m), {});
  const openCases = () => router.push('/cases');
  const scrollToOverdue = () => scrollRef.current?.scrollTo({ y: Math.max(0, overdueY.current - spacing.lg), animated: true });

  return (
    <Screen>
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={dash.isRefetching} onRefresh={onRefresh} colors={[colors.primary]} />}
      >
        <Text style={styles.hello} accessibilityRole="header">
          {greeting(now)}
          {name ? `, ${name}` : ''}
        </Text>
        <Text style={styles.date}>
          {DAYS[now.getDay()]}, {now.getDate()} {MONTHS[now.getMonth()]} {now.getFullYear()}
        </Text>

        <KpiCards
          counts={d.counts}
          kpis={d.kpis}
          onOpenCases={openCases}
          onOpenOverdue={scrollToOverdue}
          onOpenNew={openCases}
          onOpenCompleted={openCases}
        />

        <BackupWarningCard style={{ marginTop: spacing.lg }} />

        <SectionTitle title="Work to do" />
        <View style={styles.group}>
          {WORK.map((w) => (
            <QueueRow key={w.key} queue={w.key} icon={w.icon} count={d.counts[w.key]} overdue={overdueByQueue[w.key] ?? 0} />
          ))}
        </View>

        {d.counts.registration_awaiting_decision > 0 ? (
          <Notice
            tone="warning"
            icon="help-circle"
            title={`${d.counts.registration_awaiting_decision} registered case${d.counts.registration_awaiting_decision > 1 ? 's need' : ' needs'} your decision`}
            message="Tap to decide what happens next."
            onPress={() => router.push({ pathname: '/queues', params: { queue: 'registration_pending' } })}
            style={{ marginTop: spacing.md }}
          />
        ) : null}

        <Button title="Add new case" icon="add-circle-outline" fullWidth onPress={() => router.push('/case/new')} style={{ marginTop: spacing.xl }} />

        <SectionTitle title="Recently updated" />
        <View style={styles.group}>
          {d.recent_updated.length === 0 ? (
            <Text style={styles.emptyLine}>No cases yet. Tap “Add new case” to add your first one.</Text>
          ) : (
            d.recent_updated
              .slice(0, 5)
              .map((c, i, a) => (
                <CaseLine key={c.id} c={c} last={i === a.length - 1} right={<Text style={styles.lineMeta}>Updated {formatDate(c.last_updated_at)}</Text>} />
              ))
          )}
        </View>

        <View onLayout={(e) => (overdueY.current = e.nativeEvent.layout.y)}>
          <SectionTitle title={`Overdue (${d.overdue.length})`} />
        </View>
        <View style={styles.group}>
          {d.overdue.length === 0 ? (
            <Text style={styles.emptyLine}>Nothing is overdue.</Text>
          ) : (
            d.overdue.map((c, i, a) => (
              <CaseLine
                key={`${c.queue}-${c.id}`}
                c={c}
                last={i === a.length - 1}
                right={
                  <View style={styles.chips}>
                    <Chip label={`Overdue · ${daysLabel(c.days_pending) ?? ''}`} tone="danger" />
                    <Text style={styles.lineMeta}>{QUEUE_LABELS[c.queue]}</Text>
                  </View>
                }
              />
            ))
          )}
        </View>

        <View style={{ gap: spacing.md, marginTop: spacing.xl }}>
          {d.counts.total === 0 ? (
            <Notice tone="info" icon="flask-outline" title="New here? Load sample data" message="Adds demo cases so you can try every screen." onPress={() => confirmLoadSampleData()} />
          ) : null}
          <Notice
            tone={portal.running ? 'success' : 'neutral'}
            icon={portal.running ? 'wifi' : 'laptop-outline'}
            title={portal.running ? 'Web portal is running' : 'Use Case Diary on a laptop'}
            message={
              portal.running && portal.addresses[0] && portal.port
                ? `Open http://${portal.addresses[0].ip}:${portal.port} on the laptop`
                : 'Serve the web portal from this phone over Wi-Fi or hotspot.'
            }
            onPress={() => router.push('/web-portal')}
          />
        </View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: spacing.lg, paddingBottom: spacing.xxxl },
  hello: { fontSize: font.headline, lineHeight: lineHeight.headline, fontWeight: '700', color: colors.text },
  date: { fontSize: font.body, color: colors.textSecondary, marginTop: spacing.xs },
  group: { backgroundColor: colors.surface, borderRadius: radius.card, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  queueRow: { minHeight: touch.row + 8, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border },
  queueIcon: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  queueLabel: { fontSize: font.bodyLarge, lineHeight: lineHeight.bodyLarge, fontWeight: '600', color: colors.text },
  queueDesc: { fontSize: font.caption, lineHeight: lineHeight.caption, color: colors.textMuted, marginTop: 2 },
  queueCount: { fontSize: font.count, fontWeight: '700', color: colors.text, fontVariant: ['tabular-nums'], minWidth: 36, textAlign: 'right' },
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, minHeight: touch.row },
  lineBorder: { borderBottomWidth: 1, borderBottomColor: colors.border },
  lineTitle: { fontSize: font.bodyLarge, lineHeight: lineHeight.bodyLarge, fontWeight: '600', color: colors.text },
  lineMeta: { fontSize: font.caption, color: colors.textMuted },
  chips: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm, marginTop: spacing.xs },
  emptyLine: { padding: spacing.lg, fontSize: font.body, color: colors.textMuted },
});
