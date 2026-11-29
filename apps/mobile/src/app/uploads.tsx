import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Alert, FlatList, StyleSheet, Text, View } from 'react-native';
import { formatBytes, formatDateTime } from '@cms/shared';
import { OfflineBanner } from '@/components/OfflineBanner';
import { Screen } from '@/components/Screen';
import { Button, Chip, EmptyState, IconButton } from '@/components/ui';
import { useUploadQueue } from '@/providers/UploadQueueProvider';
import type { UploadJob } from '@/uploadQueue/types';
import { colors, font, spacing } from '@/theme';

function statusText(j: UploadJob): string {
  if (j.status === 'uploading') return `Uploading ${Math.round(j.progress * 100)}%`;
  if (j.status === 'failed') return `Failed after ${j.attempts} attempt${j.attempts === 1 ? '' : 's'}: ${j.error ?? ''}`;
  if (j.error) return `Retrying (attempt ${j.attempts + 1} of 5) · ${j.error}`;
  return 'Waiting';
}

export default function UploadsScreen() {
  const { jobs, retry, remove, retryAllFailed } = useUploadQueue();
  const failed = jobs.filter((j) => j.status === 'failed').length;

  return (
    <Screen banners={false}>
      <OfflineBanner />
      {failed > 0 ? (
        <View style={styles.bar}>
          <Text style={styles.barText}>{failed} failed</Text>
          <Button title="Retry all" compact icon="refresh" onPress={() => void retryAllFailed()} />
        </View>
      ) : null}
      <FlatList
        data={jobs as UploadJob[]}
        keyExtractor={(j) => j.id}
        contentContainerStyle={{ flexGrow: 1, paddingBottom: spacing.xxl }}
        ListEmptyComponent={<EmptyState icon="cloud-done-outline" title="All uploads complete" message="Scanned and attached documents appear here until they are uploaded." />}
        renderItem={({ item: j }) => (
          <View style={styles.row}>
            <Ionicons
              name={j.status === 'failed' ? 'alert-circle' : j.status === 'uploading' ? 'cloud-upload' : 'time-outline'}
              size={24}
              color={j.status === 'failed' ? colors.danger : colors.info}
            />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.name} numberOfLines={1}>
                {j.fileName}
              </Text>
              <Text style={styles.meta} numberOfLines={1} onPress={() => router.push({ pathname: '/case/[id]', params: { id: j.caseId, tab: 'documents' } })}>
                {j.caseLabel ?? 'Case'} · {j.categoryName ?? 'Document'} · {formatBytes(j.sizeBytes)} · added {formatDateTime(new Date(j.createdAt).toISOString())}
              </Text>
              <Text style={[styles.meta, j.status === 'failed' && { color: colors.danger }]} numberOfLines={3}>
                {statusText(j)}
              </Text>
              {j.status === 'uploading' ? (
                <View style={styles.track}>
                  <View style={[styles.fill, { width: `${Math.round(j.progress * 100)}%` }]} />
                </View>
              ) : null}
            </View>
            {j.status === 'failed' ? <IconButton icon="refresh" label="Retry" onPress={() => void retry(j.id)} /> : j.status === 'pending' ? <Chip label="Queued" /> : null}
            {j.status !== 'uploading' ? (
              <IconButton
                icon="trash-outline"
                color={colors.danger}
                label="Delete upload"
                onPress={() =>
                  Alert.alert('Delete this upload?', `${j.fileName} will be removed from the queue and its local copy deleted.`, [
                    { text: 'Cancel', style: 'cancel' },
                    { text: 'Delete', style: 'destructive', onPress: () => void remove(j.id) },
                  ])
                }
              />
            ) : null}
          </View>
        )}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: spacing.md, paddingHorizontal: spacing.lg, backgroundColor: colors.dangerBg },
  barText: { color: colors.danger, fontWeight: '700' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingLeft: spacing.lg, paddingRight: spacing.sm, paddingVertical: spacing.md, backgroundColor: colors.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  name: { fontSize: font.md, fontWeight: '700', color: colors.text },
  meta: { fontSize: font.xs, color: colors.textMuted },
  track: { height: 4, borderRadius: 2, backgroundColor: colors.border, marginTop: 4, overflow: 'hidden' },
  fill: { height: 4, backgroundColor: colors.info },
});
