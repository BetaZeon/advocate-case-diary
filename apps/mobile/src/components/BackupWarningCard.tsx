import { Ionicons } from '@expo/vector-icons';
import { router, type Href } from 'expo-router';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { nudgeText } from '@/lib/backupNudge';
import { useBackupNudge } from '@/lib/useBackupNudge';
import { colors, font, lineHeight, radius, spacing, toneColors, touch } from '@/theme';
import { Button } from './ui';

/**
 * "Your cases are not backed up" card. Red while Google Drive backup is not set up, amber when the last Drive backup
 * is 3 or more days old, hidden when backed up recently. "Remind me tomorrow" hides it for 24 hours.
 */
export function BackupWarningCard({ style }: { style?: StyleProp<ViewStyle> }) {
  const { nudge, snooze } = useBackupNudge();
  if (!nudge) return null;
  const text = nudgeText(nudge);
  const t = toneColors[nudge.level];
  const open = () => router.push('/backup' as Href);
  return (
    <View
      testID="backup-warning-card"
      style={[styles.card, { backgroundColor: t.bg, borderColor: t.fg }, style]}
      accessibilityLiveRegion={nudge.level === 'danger' ? 'polite' : undefined}
    >
      <View style={styles.row}>
        <Ionicons name={nudge.level === 'danger' ? 'alert-circle' : 'warning'} size={28} color={t.fg} />
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: t.fg }]} accessibilityRole="header">
            {text.title}
          </Text>
          <Text style={styles.message}>{text.message}</Text>
        </View>
      </View>
      <Button
        title={text.button}
        icon={nudge.level === 'danger' ? 'cloud-upload-outline' : 'refresh'}
        variant={nudge.level === 'danger' ? 'primary' : 'secondary'}
        fullWidth
        onPress={open}
        style={{ marginTop: spacing.md }}
      />
      <Pressable
        onPress={snooze}
        accessibilityRole="button"
        accessibilityLabel="Remind me tomorrow"
        accessibilityHint="Hides this warning for one day"
        hitSlop={8}
        style={({ pressed }) => [styles.later, pressed && { opacity: 0.6 }]}
      >
        <Text style={styles.laterText}>Remind me tomorrow</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.card, borderWidth: 1.5, padding: spacing.lg },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  title: { fontSize: font.bodyLarge, lineHeight: lineHeight.bodyLarge, fontWeight: '700' },
  message: { fontSize: font.body, lineHeight: lineHeight.body, color: colors.text, marginTop: spacing.xs },
  later: { minHeight: touch.button, alignItems: 'center', justifyContent: 'center', marginTop: spacing.xs },
  laterText: { fontSize: font.body, fontWeight: '600', color: colors.textSecondary, textDecorationLine: 'underline' },
});
