import { Ionicons } from '@expo/vector-icons';
import { router, type Href } from 'expo-router';
import { StyleSheet, Text } from 'react-native';
import { useBackupStatus } from '@/backup';
import { colors, font, spacing } from '@/theme';
import { Card } from './ui';

/** "Last backup N days ago" style warning from the backup module; tap → Backup screen. */
export function BackupWarningCard() {
  const { warning } = useBackupStatus();
  if (!warning) return null;
  const danger = warning.level === 'danger';
  const fg = danger ? colors.danger : colors.warning;
  return (
    <Card onPress={() => router.push('/backup' as Href)} style={[styles.card, { backgroundColor: danger ? colors.dangerBg : colors.warningBg, borderColor: fg }]}>
      <Ionicons name="cloud-offline-outline" size={20} color={fg} />
      <Text style={[styles.text, { color: fg }]}>{warning.message}</Text>
      <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.md },
  text: { flex: 1, fontWeight: '600', fontSize: font.md },
});
