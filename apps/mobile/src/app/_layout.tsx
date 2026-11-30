import { QueryClientProvider } from '@tanstack/react-query';
import * as Notifications from 'expo-notifications';
import { router, Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef } from 'react';
import { AppState, Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLiveUpdates } from '@cms/api';
// Also defines the backup background task at module scope.
import { BackupScheduler } from '@/backup';
import { EngineClientProvider, useEngineReady } from '@/engine/EngineProvider';
import { sweepTempFiles } from '@/engine/platform';
import { registerDailyJobsTask, requestNotificationPermission, runDailyJobsNow } from '@/jobs';
import { queryClient } from '@/lib/queryClient';
import { LockProvider, useLock } from '@/lock/LockProvider';
import { DialogHost } from '@/components/Dialog';
import { useOtaUpdates } from '@/lib/otaUpdates';
import { LockScreen } from '@/lock/LockScreen';
import { SetupScreen } from '@/lock/SetupScreen';
import { colors, font, spacing } from '@/theme';
import { portal, usePortal } from '@/webPortal';

void SplashScreen.preventAutoHideAsync();

/** White headers, dark 22/700 title, primary back chevron (MASTER.md §6). The 1px bottom border is drawn by <Screen>. */
const stackScreenOptions = {
  headerStyle: { backgroundColor: colors.surface },
  headerTintColor: colors.primary,
  headerTitleStyle: { fontWeight: '700' as const, fontSize: font.title, color: colors.text },
  headerShadowVisible: false,
  contentStyle: { backgroundColor: colors.bg },
};

/** Daily jobs on start and whenever the app returns to the foreground (the guard keeps it to at most hourly). */
function useDailyJobs(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    void runDailyJobsNow().catch(() => {});
    void registerDailyJobsTask();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void runDailyJobsNow().catch(() => {});
    });
    return () => sub.remove();
  }, [enabled]);
}

function AppShell() {
  const lock = useLock();
  const server = usePortal();
  const askedNotifications = useRef(false);
  // Over-the-air updates: check on start / return to the app and offer "Restart now" (only while unlocked).
  useOtaUpdates(lock.status === 'unlocked');
  // Every engine write (this phone or the web portal) refreshes the visible data.
  useLiveUpdates();
  useDailyJobs(lock.status === 'unlocked' || lock.status === 'locked');

  useEffect(() => {
    portal.init();
    sweepTempFiles();
  }, []);

  useEffect(() => {
    if (lock.status !== 'loading') void SplashScreen.hideAsync();
    if (lock.status === 'unlocked' && !askedNotifications.current) {
      askedNotifications.current = true;
      void requestNotificationPermission();
    }
  }, [lock.status]);

  useEffect(() => {
    const sub = Notifications.addNotificationResponseReceivedListener((r) => {
      const url = r.notification.request.content.data?.url;
      if (typeof url === 'string' && url.startsWith('/')) router.push(url as never);
    });
    return () => sub.remove();
  }, []);

  if (lock.status === 'loading') return null;
  if (lock.status === 'setup') return <SetupScreen />;

  return (
    <>
      <BackupScheduler />
      <Stack screenOptions={stackScreenOptions}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="case/new" options={{ title: 'Add new case' }} />
        <Stack.Screen name="case/[id]/index" options={{ title: 'Case' }} />
        <Stack.Screen name="case/[id]/edit" options={{ title: 'Edit case' }} />
        <Stack.Screen name="case/[id]/scan" options={{ title: 'Scan pages' }} />
        <Stack.Screen name="document/[id]" options={{ title: 'Document' }} />
        <Stack.Screen name="companies/index" options={{ title: 'Companies' }} />
        <Stack.Screen name="companies/new" options={{ title: 'Add company' }} />
        <Stack.Screen name="companies/[id]" options={{ title: 'Company' }} />
        <Stack.Screen name="reports" options={{ title: 'Reports' }} />
        <Stack.Screen name="archived" options={{ title: 'Archived and closed' }} />
        <Stack.Screen name="settings" options={{ title: 'Settings' }} />
        <Stack.Screen name="change-pin" options={{ title: 'Change PIN' }} />
        <Stack.Screen name="recovery-code" options={{ title: 'Recovery code' }} />
        <Stack.Screen name="web-portal" options={{ title: 'Web portal' }} />
        <Stack.Screen name="backup" options={{ title: 'Backup and restore' }} />
        <Stack.Screen name="email/index" options={{ title: 'Email reminders' }} />
        <Stack.Screen name="email/compose" options={{ title: 'Reminder email' }} />
        <Stack.Screen name="email/contacts" options={{ title: 'My contacts' }} />
        <Stack.Screen name="email/templates" options={{ title: 'Email templates' }} />
        <Stack.Screen name="email/template" options={{ title: 'Email template' }} />
      </Stack>
      {/* A Modal (not an overlay) so the Android back button cannot reach the screens underneath. */}
      <Modal visible={lock.status === 'locked'} animationType="none" onRequestClose={() => {}} statusBarTranslucent>
        <LockScreen serverRunning={server.running} />
      </Modal>
      <DialogHost />
    </>
  );
}

function EngineFailed({ error }: { error: Error }) {
  useEffect(() => {
    void SplashScreen.hideAsync();
  }, []);
  return (
    <ScrollView contentContainerStyle={styles.nc}>
      <Text style={styles.ncTitle}>Could not open the case database</Text>
      <Text style={styles.ncText}>{error.message}</Text>
      <Text style={styles.ncText}>Restart the app. If this keeps happening, restore a backup from the Backup screen after reinstalling.</Text>
    </ScrollView>
  );
}

function EngineGate() {
  const ready = useEngineReady();
  if (ready.status === 'loading') return null;
  if (ready.status === 'error') return <EngineFailed error={ready.error} />;
  return (
    <EngineClientProvider engine={ready.engine}>
      <LockProvider>
        <AppShell />
      </LockProvider>
    </EngineClientProvider>
  );
}

export default function RootLayout() {
  return (
    <QueryClientProvider client={queryClient}>
      <StatusBar style="dark" />
      <View style={styles.flex}>
        <EngineGate />
      </View>
    </QueryClientProvider>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  nc: { flexGrow: 1, justifyContent: 'center', padding: spacing.xl, backgroundColor: colors.bg, gap: spacing.sm },
  ncTitle: { fontSize: font.xl, fontWeight: '700', color: colors.text },
  ncText: { fontSize: font.md, color: colors.textMuted },
});
