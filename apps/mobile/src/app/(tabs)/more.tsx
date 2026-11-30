import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import { router, type Href } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useDashboard, useProfile } from '@cms/api';
import { showDialog } from '@/components/Dialog';
import { Screen } from '@/components/Screen';
import { ListGroup, ListRow, SectionTitle } from '@/components/ui';
import { confirmLoadSampleData, confirmRemoveSampleData, sampleCaseCount } from '@/features/sample/sampleData';
import { nudgeShortLabel } from '@/lib/backupNudge';
import { currentUpdateLabel } from '@/lib/otaUpdates';
import { useBackupNudge } from '@/lib/useBackupNudge';
import { useLock } from '@/lock/LockProvider';
import { colors, font, lineHeight, radius, spacing, touch } from '@/theme';
import { usePortal } from '@/webPortal';

export default function MoreScreen() {
  const profile = useProfile();
  const dash = useDashboard();
  const portal = usePortal();
  const lock = useLock();
  const { raw: nudge } = useBackupNudge(); // the dot ignores "Remind me tomorrow"
  const go = (href: Href) => () => router.push(href);
  const empty = dash.data?.counts.total === 0;
  const version = Constants.expoConfig?.version ?? '1.0.0';

  const about = () =>
    showDialog(
      'About Case Diary',
      `Version ${version} (${currentUpdateLabel()}). All your cases and documents are kept only on this phone. Use “Backup and restore” to keep a safe copy, and “Web portal” to work from a laptop.`,
      [{ text: 'Close' }],
      { icon: 'information-circle-outline' },
    );

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.scroll}>
        <Pressable
          style={({ pressed }) => [styles.profile, pressed && { backgroundColor: colors.neutralBg }]}
          onPress={go('/settings')}
          accessibilityRole="button"
          accessibilityLabel={`${profile.data?.full_name || 'Your profile'}. Edit your profile`}
        >
          <View style={styles.avatar}>
            <Ionicons name="person" size={28} color={colors.onPrimary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.name}>{profile.data?.full_name || 'Advocate'}</Text>
            {profile.data?.email ? <Text style={styles.detail}>{profile.data.email}</Text> : null}
            {profile.data?.phone ? <Text style={styles.detail}>{profile.data.phone}</Text> : null}
            <Text style={styles.edit}>Edit your profile</Text>
          </View>
          <Ionicons name="chevron-forward" size={22} color={colors.textMuted} />
        </Pressable>

        <SectionTitle title="Your work" />
        <ListGroup>
          <ListRow icon="business-outline" label="Companies" description="Insurance companies that give you cases." onPress={go('/companies')} />
          <ListRow icon="mail-outline" label="Email reminders" description="Ask companies to send back the signed WS." onPress={go('/email')} />
          <ListRow icon="people-outline" label="My contacts" description="Your own regular email addresses." onPress={go('/email/contacts')} />
          <ListRow icon="document-text-outline" label="Email templates" description="The wording of reminder emails." onPress={go('/email/templates')} />
          <ListRow icon="bar-chart-outline" label="Reports" description="Download lists of your cases as Excel or PDF." onPress={go('/reports')} />
          <ListRow icon="archive-outline" label="Archived and closed" description="Finished cases. You can still open them." onPress={go('/archived')} last />
        </ListGroup>

        <SectionTitle title="Safety and laptop" />
        <ListGroup>
          <View>
            <ListRow
              icon="cloud-upload-outline"
              label="Backup and restore"
              description={nudge ? (nudge.kind === 'stale' ? 'Your last Google Drive backup is old.' : 'Your cases are not backed up yet.') : 'Keep a safe copy of all your cases.'}
              detail={nudge ? nudgeShortLabel(nudge) : undefined}
              onPress={go('/backup' as Href)}
            />
            {nudge ? (
              <View pointerEvents="none" style={styles.dotLane} testID="backup-warning-dot">
                <View style={styles.dotBox}>
                  <View style={[styles.dot, { backgroundColor: nudge.level === 'danger' ? colors.danger : colors.warning }]} />
                </View>
              </View>
            ) : null}
          </View>
          <ListRow
            icon="laptop-outline"
            label="Web portal"
            description={portal.running ? 'Running now. Tap to see the address.' : 'Use Case Diary on a laptop.'}
            detail={portal.running ? 'On' : undefined}
            onPress={go('/web-portal')}
            last
          />
        </ListGroup>

        <SectionTitle title="App" />
        <ListGroup>
          <ListRow icon="settings-outline" label="Settings" description="Your name, office details and app lock." onPress={go('/settings')} />
          <ListRow icon="keypad-outline" label="Change PIN" description="The number you type to open the app." onPress={go('/change-pin')} />
          {empty ? (
            <ListRow icon="flask-outline" label="Load sample data" description="Add demo cases to try the app." onPress={() => confirmLoadSampleData()} />
          ) : null}
          {!empty && sampleCaseCount() > 0 ? (
            <ListRow
              icon="trash-outline"
              label="Remove sample data"
              description="Delete the practice cases and companies. Your own cases stay."
              onPress={() => confirmRemoveSampleData()}
            />
          ) : null}
          <ListRow icon="information-circle-outline" label="About" description={`Version ${version}`} onPress={about} last />
        </ListGroup>

        <ListGroup style={{ marginTop: spacing.xl }}>
          <ListRow icon="lock-closed-outline" label="Lock the app now" description="You will need your PIN to open it again." tone="danger" onPress={() => lock.lock()} chevron={false} last />
        </ListGroup>
        <Text style={styles.version}>Case Diary {version} · your data is kept on this phone</Text>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: spacing.lg, paddingBottom: spacing.xxxl },
  profile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: touch.row,
    padding: spacing.lg,
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
  },
  avatar: { width: 56, height: 56, borderRadius: 28, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: font.title, lineHeight: lineHeight.title, fontWeight: '700', color: colors.text },
  detail: { fontSize: font.body, color: colors.textSecondary },
  edit: { fontSize: font.body, fontWeight: '600', color: colors.primary, marginTop: spacing.xs },
  // warning dot on the top-right of the Backup row icon (the icon is 40×40, vertically centred, after spacing.lg)
  dotLane: { position: 'absolute', left: spacing.lg, top: 0, bottom: 0, width: 40, justifyContent: 'center' },
  dotBox: { width: 40, height: 40 },
  dot: { position: 'absolute', top: -2, right: -2, width: 14, height: 14, borderRadius: 7, borderWidth: 2, borderColor: colors.surface },
  version: { textAlign: 'center', color: colors.textMuted, fontSize: font.caption, marginTop: spacing.lg },
});
