import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import { router, type Href } from 'expo-router';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useDashboard, useProfile } from '@cms/api';
import { Screen } from '@/components/Screen';
import type { IconName } from '@/components/ui';
import { confirmLoadSampleData } from '@/features/sample/sampleData';
import { useLock } from '@/lock/LockProvider';
import { colors, font, radius, spacing } from '@/theme';
import { usePortal } from '@/webPortal';

function Item({ icon, label, onPress, danger, detail }: { icon: IconName; label: string; onPress: () => void; danger?: boolean; detail?: string }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={detail ? `${label}, ${detail}` : label} style={({ pressed }) => [styles.item, pressed && { backgroundColor: colors.neutralBg }]}>
      <Ionicons name={icon} size={22} color={danger ? colors.danger : colors.primary} />
      <Text style={[styles.label, danger && { color: colors.danger }]}>{label}</Text>
      {detail ? <Text style={styles.detail}>{detail}</Text> : null}
      {!danger ? <Ionicons name="chevron-forward" size={18} color={colors.textFaint} /> : null}
    </Pressable>
  );
}

export default function MoreScreen() {
  const profile = useProfile();
  const dash = useDashboard();
  const portal = usePortal();
  const lock = useLock();
  const go = (href: Href) => () => router.push(href);
  const empty = dash.data?.counts.total === 0;
  const version = Constants.expoConfig?.version ?? '1.0.0';

  const about = () =>
    Alert.alert(
      'Case Diary',
      `Version ${version}\n\nPhone-server edition: all cases and documents are stored only on this phone. Use Backup to keep a copy on Google Drive or in a file, and Web portal to work from a laptop on the same Wi-Fi or hotspot.`,
    );

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: spacing.lg }}>
        <Pressable style={styles.profile} onPress={go('/settings')} accessibilityRole="button" accessibilityLabel="Edit profile">
          <View style={styles.avatar}>
            <Ionicons name="person" size={26} color={colors.onPrimary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.name}>{profile.data?.full_name || 'Advocate'}</Text>
            {profile.data?.email ? <Text style={styles.detail}>{profile.data.email}</Text> : null}
            {profile.data?.phone ? <Text style={styles.detail}>{profile.data.phone}</Text> : null}
          </View>
        </Pressable>
        <View style={styles.group}>
          <Item icon="business-outline" label="Companies" onPress={go('/companies')} />
          <Item icon="bar-chart-outline" label="Reports" onPress={go('/reports')} />
          <Item icon="archive-outline" label="Archived and closed cases" onPress={go('/archived')} />
        </View>
        <View style={styles.group}>
          <Item icon="laptop-outline" label="Web portal" detail={portal.running ? 'On' : undefined} onPress={go('/web-portal')} />
          <Item icon="cloud-upload-outline" label="Backup and restore" onPress={go('/backup' as Href)} />
        </View>
        <View style={styles.group}>
          <Item icon="settings-outline" label="Settings" onPress={go('/settings')} />
          <Item icon="keypad-outline" label="Change PIN" onPress={go('/change-pin')} />
          {empty ? <Item icon="flask-outline" label="Load sample data" onPress={() => confirmLoadSampleData()} /> : null}
          <Item icon="information-circle-outline" label="About" onPress={about} />
        </View>
        <View style={styles.group}>
          <Item icon="lock-closed-outline" label="Lock now" danger onPress={() => lock.lock()} />
        </View>
        <Text style={styles.version}>Case Diary v{version} · data stored on this phone</Text>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  profile: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginBottom: spacing.lg },
  avatar: { width: 52, height: 52, borderRadius: 26, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: font.lg, fontWeight: '700', color: colors.text },
  group: { backgroundColor: colors.surface, borderRadius: radius.lg, overflow: 'hidden', marginBottom: spacing.lg, borderWidth: 1, borderColor: colors.border },
  item: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 64, paddingHorizontal: spacing.lg, borderBottomWidth: 1, borderBottomColor: colors.border },
  label: { flex: 1, fontSize: font.body, color: colors.text, fontWeight: '600' },
  detail: { fontSize: font.sm, color: colors.textMuted },
  version: { textAlign: 'center', color: colors.textMuted, fontSize: font.caption, marginTop: spacing.md },
});
