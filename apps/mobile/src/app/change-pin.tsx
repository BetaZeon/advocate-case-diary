import { router } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { showDialog } from '@/components/Dialog';
import { Screen } from '@/components/Screen';
import { Button, Card, InlineError } from '@/components/ui';
import { useLock } from '@/lock/LockProvider';
import { formatWait, pinProblem, PIN_MAX_LENGTH, PIN_MIN_LENGTH } from '@/lock/pin';
import { PinInput } from '@/lock/PinInput';
import { colors, spacing } from '@/theme';

export default function ChangePinScreen() {
  const lock = useLock();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const problem = pinProblem(next, confirm);
    if (problem) return setError(problem);
    if (next === current) return setError('The new PIN must be different.');
    setBusy(true);
    setError(null);
    try {
      const r = await lock.changePin(current, next);
      if (r.ok) {
        showDialog('Your PIN has been changed', 'Use the new PIN to open the app from now on.', [{ text: 'Done' }], { icon: 'checkmark-circle-outline' });
        router.back();
        return;
      }
      setCurrent('');
      if (r.reason === 'locked') setError(`Too many wrong PINs. Try again in ${formatWait(r.lockedUntil - Date.now())}.`);
      else if (r.reason === 'wrong') setError(r.lockedUntil ? `Wrong PIN. Try again in ${formatWait(r.lockedUntil - Date.now())}.` : 'The current PIN is wrong.');
      else setError('No PIN is set.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.md }} keyboardShouldPersistTaps="handled">
        <Card style={{ gap: spacing.md }}>
          <PinInput label="Current PIN" value={current} onChangeText={setCurrent} autoFocus testID="current-pin" />
          <PinInput label={`New PIN (${PIN_MIN_LENGTH}–${PIN_MAX_LENGTH} digits)`} value={next} onChangeText={setNext} testID="new-pin" />
          <PinInput label="Repeat new PIN" value={confirm} onChangeText={setConfirm} onSubmitEditing={save} testID="confirm-pin" />
          <InlineError message={error} />
          <Button title="Change PIN" icon="checkmark" onPress={save} loading={busy} disabled={current.length < PIN_MIN_LENGTH} />
        </Card>
        <Text style={styles.note}>Forgot your PIN? On the lock screen tap “Forgot PIN?” to set a new one with your phone’s screen lock or your recovery code (Settings → Recovery code).</Text>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({ note: { color: colors.textMuted, fontSize: 15, lineHeight: 21 } });
