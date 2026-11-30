import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { memo, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useDashboard } from '@cms/api';
import { QUEUE_DESCRIPTIONS, QUEUE_LABELS, type QueueKey } from '@cms/shared';
import { BottomSheet } from '@/components/BottomSheet';
import { CaseList } from '@/components/CaseList';
import { Screen } from '@/components/Screen';
import { SearchBar } from '@/components/SearchBar';
import { Button, type IconName } from '@/components/ui';
import { useDebounced } from '@/lib/useDebounced';
import { colors, font, lineHeight, radius, spacing, touch } from '@/theme';

const QUEUES: { key: QueueKey; icon: IconName }[] = [
  { key: 'vakalatnama_pending', icon: 'document-text-outline' },
  { key: 'jawabdawa_to_send', icon: 'paper-plane-outline' },
  { key: 'jawabdawa_pending', icon: 'hourglass-outline' },
  { key: 'registration_pending', icon: 'git-branch-outline' },
  { key: 'my_allocated', icon: 'briefcase-outline' },
  { key: 'archived', icon: 'archive-outline' },
];
const KEYS = QUEUES.map((q) => q.key) as string[];
const ICON = Object.fromEntries(QUEUES.map((q) => [q.key, q.icon])) as Record<QueueKey, IconName>;

const EMPTY: Record<QueueKey, string> = {
  my_allocated: 'No allocated cases.',
  vakalatnama_pending: 'All Vakalatnamas received.',
  jawabdawa_to_send: 'No Jawabdawa waiting to be sent.',
  jawabdawa_pending: 'No Jawabdawa awaiting the signed copy.',
  registration_pending: 'Nothing sent for registration.',
  archived: 'No archived or closed cases.',
};

const QueueChoice = memo(function QueueChoice({ queue, count, selected, onPress }: { queue: QueueKey; count?: number; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={`${QUEUE_LABELS[queue]}${count !== undefined ? `: ${count} case${count === 1 ? '' : 's'}` : ''}. ${QUEUE_DESCRIPTIONS[queue]}${selected ? '. Showing now' : ''}`}
      onPress={onPress}
      android_ripple={{ color: 'rgba(15,23,42,0.06)' }}
      style={({ pressed }) => [styles.choice, selected && { backgroundColor: colors.primarySoft }, pressed && { backgroundColor: colors.neutralBg }]}
    >
      <View style={styles.choiceIcon}>
        <Ionicons name={ICON[queue]} size={24} color={colors.primary} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={styles.choiceLabel}>{QUEUE_LABELS[queue]}</Text>
        <Text style={styles.choiceDesc}>{QUEUE_DESCRIPTIONS[queue]}</Text>
        {selected ? <Text style={styles.showing}>Showing now</Text> : null}
      </View>
      {count !== undefined ? <Text style={styles.count}>{count}</Text> : null}
      {selected ? <Ionicons name="checkmark-circle" size={26} color={colors.primary} /> : null}
    </Pressable>
  );
});

export default function QueuesScreen() {
  const params = useLocalSearchParams<{ queue?: string }>();
  const initial = KEYS.includes(params.queue ?? '') ? (params.queue as QueueKey) : 'vakalatnama_pending';
  const [queue, setQueue] = useState<QueueKey>(initial);
  const [picking, setPicking] = useState(false);
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const dash = useDashboard();
  const counts = dash.data?.counts;

  // Dashboard rows navigate here with ?queue=… (adjust state when the param changes).
  const [lastParam, setLastParam] = useState(params.queue);
  if (params.queue !== lastParam) {
    setLastParam(params.queue);
    if (params.queue && KEYS.includes(params.queue)) setQueue(params.queue as QueueKey);
  }

  const listParams = useMemo(() => ({ search: q || undefined }), [q]);
  const count = counts ? counts[queue] : undefined;

  return (
    <Screen>
      <View style={styles.header}>
        <Text style={styles.pickLabel}>Showing</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Showing ${QUEUE_LABELS[queue]}${count !== undefined ? `, ${count} cases` : ''}. Tap to choose another list`}
          onPress={() => setPicking(true)}
          style={({ pressed }) => [styles.picker, pressed && { backgroundColor: colors.primarySoft }]}
          testID="queue-picker"
        >
          <Ionicons name={ICON[queue]} size={24} color={colors.primary} />
          <Text style={styles.pickerText} accessibilityRole="header">
            {QUEUE_LABELS[queue]}
            {count !== undefined ? ` (${count})` : ''}
          </Text>
          <Text style={styles.change}>Change</Text>
          <Ionicons name="chevron-down" size={22} color={colors.primary} />
        </Pressable>
        <Text style={styles.desc}>{QUEUE_DESCRIPTIONS[queue]}</Text>
        {queue === 'jawabdawa_pending' ? (
          <Button
            title="Email reminders"
            icon="mail-outline"
            variant="secondary"
            fullWidth
            onPress={() => router.push('/email')}
            accessibilityHint="Write emails asking companies to send back the signed WS"
            style={{ marginTop: spacing.sm }}
          />
        ) : null}
      </View>
      <SearchBar value={search} onChange={setSearch} label="Search this list" placeholder="Name, case no., claim no., vehicle…" />
      <CaseList
        key={queue}
        queue={queue}
        params={listParams}
        withActions
        showDays={queue !== 'my_allocated' && queue !== 'archived'}
        emptyTitle={q ? 'No matching cases' : 'All clear'}
        emptyMessage={q ? 'Try a different search.' : EMPTY[queue]}
      />
      <BottomSheet visible={picking} onClose={() => setPicking(false)} title="Which work do you want to see?" scroll>
        <View style={styles.group}>
          {QUEUES.map((w) => (
            <QueueChoice
              key={w.key}
              queue={w.key}
              count={counts ? counts[w.key] : undefined}
              selected={w.key === queue}
              onPress={() => {
                setQueue(w.key);
                setSearch('');
                setPicking(false);
              }}
            />
          ))}
        </View>
      </BottomSheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, gap: spacing.xs },
  pickLabel: { fontSize: font.caption, fontWeight: '600', color: colors.textSecondary },
  picker: {
    minHeight: touch.primaryButton,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radius.button,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
  },
  pickerText: { flex: 1, fontSize: font.bodyLarge, lineHeight: lineHeight.bodyLarge, fontWeight: '700', color: colors.text },
  change: { fontSize: font.body, fontWeight: '600', color: colors.primary },
  desc: { fontSize: font.body, lineHeight: lineHeight.body, color: colors.textSecondary, marginTop: spacing.xs },
  group: { borderRadius: radius.card, borderWidth: 1, borderColor: colors.border, overflow: 'hidden', backgroundColor: colors.surface },
  choice: { minHeight: touch.row + 8, flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border },
  choiceIcon: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  choiceLabel: { fontSize: font.bodyLarge, lineHeight: lineHeight.bodyLarge, fontWeight: '600', color: colors.text },
  choiceDesc: { fontSize: font.caption, lineHeight: lineHeight.caption, color: colors.textMuted, marginTop: 2 },
  showing: { fontSize: font.caption, fontWeight: '700', color: colors.primary, marginTop: 2 },
  count: { fontSize: font.count, fontWeight: '700', color: colors.text, fontVariant: ['tabular-nums'], minWidth: 36, textAlign: 'right' },
});
