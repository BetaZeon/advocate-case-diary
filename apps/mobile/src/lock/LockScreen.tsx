import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useProfile } from '@cms/api';
import { Button, InlineError } from '@/components/ui';
import { colors, radius, spacing } from '@/theme';
import { formatWait, MAX_FREE_ATTEMPTS } from './pin';
import { lockColors, PRIMARY_HEIGHT, type } from './lockTheme';
import { PinInput } from './PinInput';
import { RecoveryFlow } from './RecoveryFlow';
import { useLock } from './LockProvider';
import { pinVault } from './vault';

/** Shown on cold start and after the idle timeout. */
export function LockScreen({ serverRunning }: { serverRunning?: boolean }) {
  const lock = useLock();
  const profile = useProfile();
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lockedUntil, setLockedUntil] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [forgot, setForgot] = useState(false);
  const triedBio = useRef(false);

  useEffect(() => {
    void pinVault.lockedUntil().then(setLockedUntil);
  }, []);

  useEffect(() => {
    if (!lockedUntil) return;
    const t = setInterval(() => {
      const n = Date.now();
      setNow(n);
      if (n >= lockedUntil) {
        setLockedUntil(null);
        setError(null);
      }
    }, 500);
    return () => clearInterval(t);
  }, [lockedUntil]);

  const tryBiometric = useCallback(() => {
    void lock.unlockWithBiometrics();
  }, [lock]);

  useEffect(() => {
    if (triedBio.current || !lock.biometricEnabled || !lock.biometricAvailable) return;
    triedBio.current = true;
    tryBiometric();
  }, [lock.biometricEnabled, lock.biometricAvailable, tryBiometric]);

  const submit = async () => {
    if (busy || lockedUntil) return;
    setBusy(true);
    try {
      const r = await lock.unlock(pin);
      setPin('');
      if (r.ok) return;
      if (r.reason === 'locked') {
        setLockedUntil(r.lockedUntil);
        setError('Too many wrong PINs.');
      } else if (r.reason === 'wrong') {
        setLockedUntil(r.lockedUntil);
        const left = MAX_FREE_ATTEMPTS - r.failures;
        setError(r.lockedUntil ? 'Too many wrong PINs.' : `Wrong PIN. ${left} attempt${left === 1 ? '' : 's'} left before a delay.`);
      } else setError('No PIN is set.');
    } finally {
      setBusy(false);
    }
  };

  const name = profile.data?.full_name;
  const waiting = lockedUntil ? lockedUntil - now : 0;

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <View style={styles.brand}>
            <View style={styles.logo}>
              <Ionicons name="lock-closed" size={32} color={colors.onPrimary} />
            </View>
            <Text style={styles.title}>Case Diary</Text>
            {!forgot ? <Text style={styles.subtitle}>{name ? `Welcome back, ${name}` : 'Enter your PIN to continue'}</Text> : null}
          </View>
          <View style={styles.card}>
            {forgot ? (
              <RecoveryFlow onClose={() => setForgot(false)} />
            ) : (
              <>
                <PinInput label="PIN" value={pin} onChangeText={setPin} onSubmitEditing={submit} autoFocus editable={!lockedUntil} testID="unlock-pin" />
                <InlineError message={error} />
                {lockedUntil ? <Text style={styles.wait}>Try again in {formatWait(waiting)}</Text> : null}
                <Button title="Unlock" icon="lock-open-outline" onPress={submit} loading={busy} disabled={pin.length < 4 || !!lockedUntil} style={{ minHeight: PRIMARY_HEIGHT }} />
                {lock.biometricEnabled && lock.biometricAvailable ? (
                  <Button title="Use fingerprint" icon="finger-print" variant="secondary" onPress={tryBiometric} disabled={!!lockedUntil} />
                ) : null}
                <Button
                  title="Forgot PIN?"
                  icon="help-circle-outline"
                  variant="secondary"
                  onPress={() => {
                    setPin('');
                    setError(null);
                    setForgot(true);
                  }}
                />
              </>
            )}
          </View>
          {serverRunning ? (
            <View style={styles.serverNote}>
              <Ionicons name="wifi" size={16} color={colors.info} />
              <Text style={styles.serverText}>The web portal keeps running while the app is locked.</Text>
            </View>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export const lockStyles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  scroll: { flexGrow: 1, justifyContent: 'center', padding: spacing.lg, gap: spacing.xl },
  brand: { alignItems: 'center', gap: spacing.xs },
  logo: { width: 64, height: 64, borderRadius: 32, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.sm },
  title: { fontSize: type.headline, fontWeight: '700', color: colors.text, textAlign: 'center' },
  subtitle: { fontSize: type.body, color: lockColors.textSecondary, textAlign: 'center' },
  card: { backgroundColor: colors.surface, borderRadius: 12, borderWidth: 1, borderColor: colors.border, padding: spacing.lg, gap: spacing.md },
  wait: { fontSize: type.body, color: colors.warning, fontWeight: '700', textAlign: 'center' },
  info: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, backgroundColor: lockColors.infoSoft, borderRadius: radius.md, padding: spacing.md },
  infoText: { flex: 1, color: colors.text, fontSize: type.body },
  serverNote: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, backgroundColor: lockColors.infoSoft, borderRadius: radius.md, padding: spacing.md },
  serverText: { flex: 1, color: colors.text, fontSize: type.caption },
});
const styles = lockStyles;
