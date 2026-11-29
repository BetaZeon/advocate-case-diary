import { Ionicons } from '@expo/vector-icons';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Alert, AppState, Modal, StyleSheet, Text, View } from 'react-native';
import { useSignOut } from '@cms/api';
import { Button } from '@/components/ui';
import { useUploadQueue } from '@/providers/UploadQueueProvider';
import { colors, font, radius, spacing } from '@/theme';
import { InactivityMonitor, SESSION_IDLE_TIMEOUT_MS, type AppStateName } from './inactivity';

/**
 * Signs the advocate out after SESSION_IDLE_TIMEOUT_MS without interaction (BRD §17.2), including time spent
 * in the background. Shows a 1-minute warning with "Stay signed in". Never signs out while an upload is running.
 * Touches are observed with a capture-phase responder that never claims the gesture.
 */
export function SessionTimeout({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const signOut = useSignOut();
  const { jobs } = useUploadQueue();
  const busy = jobs.some((j) => j.status === 'uploading');
  const [deadline, setDeadline] = useState<number | null>(null);
  const [busyRef] = useState(() => ({ current: false }));

  const [monitor] = useState(
    () =>
      new InactivityMonitor({
        now: Date.now,
        timers: { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) },
        appState: {
          current: () => AppState.currentState as AppStateName,
          subscribe: (l) => {
            const sub = AppState.addEventListener('change', (s) => l(s as AppStateName));
            return () => sub.remove();
          },
        },
        isBusy: () => busyRef.current,
        onWarn: (d) => setDeadline(d),
        onWarnCleared: () => setDeadline(null),
        onTimeout: () => {
          setDeadline(null);
          signOut.mutate(undefined, {
            onSettled: () =>
              Alert.alert('Signed out', `You were signed out after ${Math.round(SESSION_IDLE_TIMEOUT_MS / 60_000)} minutes of inactivity. Queued uploads resume after you sign in again.`),
          });
        },
      }),
  );

  useEffect(() => {
    if (!enabled) return;
    monitor.start();
    return () => monitor.stop();
  }, [enabled, monitor]);

  useEffect(() => {
    busyRef.current = busy;
    if (!busy) monitor.notifyIdle();
  }, [busy, busyRef, monitor]);

  return (
    <View
      style={styles.flex}
      onStartShouldSetResponderCapture={() => {
        if (enabled) monitor.activity();
        return false;
      }}
    >
      {children}
      {enabled && deadline ? <IdleWarning deadline={deadline} onStay={() => monitor.activity()} onSignOut={() => signOut.mutate()} /> : null}
    </View>
  );
}

function IdleWarning({ deadline, onStay, onSignOut }: { deadline: number; onStay: () => void; onSignOut: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const seconds = useMemo(() => Math.max(0, Math.ceil((deadline - now) / 1000)), [deadline, now]);
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onStay} statusBarTranslucent>
      <View style={styles.backdrop}>
        <View style={styles.card} accessibilityRole="alert">
          <Ionicons name="time-outline" size={36} color={colors.warning} />
          <Text style={styles.title}>Still there?</Text>
          <Text style={styles.countdown}>
            {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
          </Text>
          <Text style={styles.text}>For security you will be signed out because the app has not been used for a while.</Text>
          <Button title="Stay signed in" icon="checkmark" onPress={onStay} style={styles.btn} />
          <Button title="Sign out now" variant="ghost" onPress={onSignOut} style={styles.btn} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  backdrop: { flex: 1, backgroundColor: colors.overlay, alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.xl, alignItems: 'center', gap: spacing.sm, alignSelf: 'stretch' },
  title: { fontSize: font.xl, fontWeight: '700', color: colors.text },
  countdown: { fontSize: 32, fontWeight: '800', color: colors.warning, fontVariant: ['tabular-nums'] },
  text: { fontSize: font.md, color: colors.textMuted, textAlign: 'center', marginBottom: spacing.sm },
  btn: { alignSelf: 'stretch' },
});
