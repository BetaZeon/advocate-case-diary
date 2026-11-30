import { Stack, router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { showDialog } from '@/components/Dialog';
import { Screen } from '@/components/Screen';
import { Button, Card, InlineError } from '@/components/ui';
import { useLock } from '@/lock/LockProvider';
import { lockColors, PRIMARY_HEIGHT, type } from '@/lock/lockTheme';
import { formatWait, PIN_MIN_LENGTH } from '@/lock/pin';
import { PinInput } from '@/lock/PinInput';
import { RecoveryCodeView } from '@/lock/RecoveryCodeView';
import { colors, spacing } from '@/theme';

/** Settings → Recovery code: confirm it's you (PIN or phone screen lock), then make a new code. */
export default function RecoveryCodeScreen() {
  const lock = useLock();
  const [pin, setPin] = useState('');
  const [deviceOk, setDeviceOk] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void lock.deviceLockAvailable().then(setDeviceOk);
  }, [lock]);

  const verified = () => {
    setPin('');
    setError(null);
    setCode(lock.newRecoveryCode());
  };

  const checkPin = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await lock.verifyPin(pin);
      setPin('');
      if (r.ok) return verified();
      if (r.reason === 'locked') setError(`Too many wrong PINs. Try again in ${formatWait(r.lockedUntil - Date.now())}.`);
      else if (r.reason === 'wrong') setError(r.lockedUntil ? `Wrong PIN. Try again in ${formatWait(r.lockedUntil - Date.now())}.` : 'Wrong PIN. Try again.');
      else setError('No PIN is set.');
    } finally {
      setBusy(false);
    }
  };

  const checkDevice = async () => {
    lock.setBusy(true);
    try {
      if (await lock.verifyWithDevice()) verified();
      else setError('Your phone’s screen lock was not confirmed. Try again.');
    } finally {
      lock.setBusy(false);
    }
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Recovery code' }} />
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        {code ? (
          <Card style={styles.card}>
            <RecoveryCodeView
              code={code}
              title="Your new recovery code"
              intro="From now on, only this code works. Your old recovery code no longer works."
              onDone={async () => {
                await lock.saveRecoveryCode(code);
                showDialog('Your recovery code is saved', 'Keep the written code in a safe place, away from this phone.', [{ text: 'Done' }], { icon: 'checkmark-circle-outline' });
                router.back();
              }}
            />
          </Card>
        ) : (
          <Card style={styles.card}>
            <Text style={styles.title} accessibilityRole="header">
              Make a new recovery code
            </Text>
            <Text style={styles.body}>
              If you forget your PIN, a recovery code lets you set a new one. For safety the old code cannot be shown again, so you get a new code
              here. First confirm it’s you.
            </Text>
            <PinInput label="Your PIN" value={pin} onChangeText={setPin} onSubmitEditing={checkPin} autoFocus testID="recovery-verify-pin" />
            <InlineError message={error} />
            <Button title="Continue" icon="arrow-forward" onPress={checkPin} loading={busy} disabled={pin.length < PIN_MIN_LENGTH} style={{ minHeight: PRIMARY_HEIGHT }} />
            {deviceOk ? <Button title="Use phone’s screen lock instead" icon="phone-portrait-outline" variant="secondary" onPress={checkDevice} /> : null}
          </Card>
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: spacing.lg, gap: spacing.md },
  card: { gap: spacing.md },
  title: { fontSize: type.title, fontWeight: '700', color: colors.text },
  body: { fontSize: type.body, lineHeight: 25, color: lockColors.textSecondary },
});
