import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { useDashboard } from '@cms/api';
import { QUEUE_DESCRIPTIONS, QUEUE_LABELS, type QueueKey } from '@cms/shared';
import { StyleSheet, Text } from 'react-native';
import { colors, font, spacing } from '@/theme';
import { CaseList } from '@/components/CaseList';
import { Screen } from '@/components/Screen';
import { SearchBar } from '@/components/SearchBar';
import { SegmentedControl, type Segment } from '@/components/SegmentedControl';
import { useDebounced } from '@/lib/useDebounced';

const QUEUES: QueueKey[] = ['my_allocated', 'vakalatnama_pending', 'jawabdawa_to_send', 'jawabdawa_pending', 'registration_pending', 'archived'];

const SHORT: Record<QueueKey, string> = {
  my_allocated: 'Allocated',
  vakalatnama_pending: 'Vakalatnama',
  jawabdawa_to_send: 'Jawabdawa to send',
  jawabdawa_pending: 'Jawabdawa pending',
  registration_pending: 'Registration',
  archived: 'Archived',
};

const EMPTY: Record<QueueKey, string> = {
  my_allocated: 'No allocated cases.',
  vakalatnama_pending: 'All Vakalatnamas received.',
  jawabdawa_to_send: 'No Jawabdawa waiting to be sent.',
  jawabdawa_pending: 'No Jawabdawa awaiting the signed copy.',
  registration_pending: 'Nothing sent for registration.',
  archived: 'No archived or closed cases.',
};

export default function QueuesScreen() {
  const params = useLocalSearchParams<{ queue?: string }>();
  const initial = (QUEUES as string[]).includes(params.queue ?? '') ? (params.queue as QueueKey) : 'vakalatnama_pending';
  const [queue, setQueue] = useState<QueueKey>(initial);
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const dash = useDashboard();

  // Dashboard cards navigate here with ?queue=… (adjust state when the param changes).
  const [lastParam, setLastParam] = useState(params.queue);
  if (params.queue !== lastParam) {
    setLastParam(params.queue);
    if (params.queue && (QUEUES as string[]).includes(params.queue)) setQueue(params.queue as QueueKey);
  }

  const segments = useMemo<Segment<QueueKey>[]>(() => {
    const c = dash.data?.counts;
    return QUEUES.map((k) => ({ key: k, label: SHORT[k], count: c ? c[k] : undefined }));
  }, [dash.data]);

  const listParams = useMemo(() => ({ search: q || undefined }), [q]);

  return (
    <Screen>
      <SegmentedControl segments={segments} value={queue} onChange={setQueue} />
      <Text style={styles.title} accessibilityRole="header">
        {QUEUE_LABELS[queue]}
      </Text>
      <Text style={styles.desc}>{QUEUE_DESCRIPTIONS[queue]}</Text>
      <SearchBar value={search} onChange={setSearch} placeholder={`Search ${QUEUE_LABELS[queue]}`} />
      <CaseList
        key={queue}
        queue={queue}
        params={listParams}
        withActions
        showDays={queue !== 'my_allocated' && queue !== 'archived'}
        emptyTitle={q ? 'No matching cases' : 'All clear'}
        emptyMessage={q ? 'Try a different search.' : EMPTY[queue]}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: font.title, fontWeight: '700', color: colors.text, paddingHorizontal: spacing.lg, marginTop: spacing.xs },
  desc: { fontSize: font.body, color: colors.textSecondary, paddingHorizontal: spacing.lg, marginTop: 2 },
});
