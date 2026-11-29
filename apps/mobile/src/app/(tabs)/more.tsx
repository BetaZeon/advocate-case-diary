import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import { router, type Href } from 'expo-router';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useProfile, useSession, useSignOut } from '@cms/api';
import { Screen } from '@/components/Screen';
import type { IconName } from '@/components/ui';
import { useUploadQueue } from '@/providers/UploadQueueProvider';
import { colors, font, radius, spacing } from '@/theme';

function Item({ icon, label, onPress, danger, detail }: { icon: IconName; label: string; onPress: () => void; danger?: boolean; detail?: string }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [styles.item, pressed && { backgroundColor: colors.neutralBg }]}>
      <Ionicons name={icon} size={22} color={danger ? colors.danger : colors.primary} />
      <Text style={[styles.label, danger && { color: colors.danger }]}>{label}</Text>
      {detail ? <Text style={styles.detail}>{detail}</Text> : null}
      {!danger ? <Ionicons name="chevron-forward" size={18} color={colors.textFaint} /> : null}
    </Pressable>
  );
}

export default function MoreScreen() {
  const { user } = useSession();
  const profile = useProfile();
  const signOut = useSignOut();
  const { jobs } = useUploadQueue();
  const go = (href: Href) => () => router.push(href);

  const logout = () => {
    const pending = jobs.length;
    Alert.alert(
      'Log out?',
      pending > 0 ? `${pending} upload${pending > 1 ? 's are' : ' is'} still queued. They will resume when you sign in again.` : 'You will need to sign in again.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Log out', style: 'destructive', onPress: () => signOut.mutate() },
      ],
    );
  };

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: spacing.lg }}>
        <View style={styles.profile}>
          <View style={styles.avatar}>
            <Ionicons name="person" size={26} color={colors.onPrimary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.name}>{profile.data?.full_name ?? 'Advocate'}</Text>
            <Text style={styles.detail}>{profile.data?.email ?? user?.email ?? ''}</Text>
            {profile.data?.phone ? <Text style={styles.detail}>{profile.data.phone}</Text> : null}
          </View>
        </View>
        <View style={styles.group}>
          <Item icon="business-outline" label="Companies" onPress={go('/companies')} />
          <Item icon="bar-chart-outline" label="Reports" onPress={go('/reports')} />
          <Item icon="archive-outline" label="Archived / Closed cases" onPress={go('/archived')} />
          <Item icon="cloud-upload-outline" label="Uploads" detail={jobs.length ? String(jobs.length) : undefined} onPress={go('/uploads')} />
        </View>
        <View style={styles.group}>
          <Item icon="settings-outline" label="Settings" onPress={go('/settings')} />
          <Item icon="key-outline" label="Change password" onPress={go('/change-password')} />
        </View>
        <View style={styles.group}>
          <Item icon="log-out-outline" label={signOut.isPending ? 'Logging out…' : 'Log out'} danger onPress={logout} />
        </View>
        <Text style={styles.version}>Case Diary v{Constants.expoConfig?.version ?? '1.0.0'}</Text>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  profile: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginBottom: spacing.lg },
  avatar: { width: 52, height: 52, borderRadius: 26, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: font.lg, fontWeight: '700', color: colors.text },
  group: { backgroundColor: colors.surface, borderRadius: radius.lg, overflow: 'hidden', marginBottom: spacing.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  item: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 56, paddingHorizontal: spacing.lg, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  label: { flex: 1, fontSize: font.md, color: colors.text, fontWeight: '500' },
  detail: { fontSize: font.sm, color: colors.textMuted },
  version: { textAlign: 'center', color: colors.textFaint, fontSize: font.xs, marginTop: spacing.md },
});
