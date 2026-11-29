import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useUploadQueue } from '@/providers/UploadQueueProvider';
import { colors, font, spacing } from '@/theme';

/** Global strip shown while uploads are queued / running / failed. Tap → Uploads screen. */
export function UploadsIndicator() {
  const { jobs } = useUploadQueue();
  if (jobs.length === 0) return null;
  const failed = jobs.filter((j) => j.status === 'failed').length;
  const active = jobs.find((j) => j.status === 'uploading');
  const waiting = jobs.length - failed;
  let text: string;
  if (active) text = `Uploading ${active.fileName} (${Math.round(active.progress * 100)}%)${waiting > 1 ? ` · ${waiting - 1} more queued` : ''}`;
  else if (waiting > 0) text = `${waiting} upload${waiting > 1 ? 's' : ''} waiting`;
  else text = '';
  if (failed > 0) text = `${text ? `${text} · ` : ''}${failed} failed`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Uploads: ${text}. Open uploads`}
      onPress={() => router.push('/uploads')}
      style={[styles.bar, failed > 0 && { backgroundColor: colors.dangerBg }]}
    >
      <Ionicons name={failed > 0 ? 'alert-circle' : 'cloud-upload-outline'} size={18} color={failed > 0 ? colors.danger : colors.info} />
      <Text style={[styles.text, failed > 0 && { color: colors.danger }]} numberOfLines={1}>
        {text}
      </Text>
      {active ? (
        <View style={styles.track}>
          <View style={[styles.fill, { width: `${Math.round(active.progress * 100)}%` }]} />
        </View>
      ) : null}
      <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    minHeight: 40,
    backgroundColor: colors.infoBg,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  text: { flex: 1, color: colors.info, fontSize: font.sm, fontWeight: '600' },
  track: { width: 56, height: 4, borderRadius: 2, backgroundColor: colors.border, overflow: 'hidden' },
  fill: { height: 4, backgroundColor: colors.info },
});
