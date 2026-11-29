import { Ionicons } from '@expo/vector-icons';
import { useRef, useState } from 'react';
import { KeyboardAvoidingView, ScrollView, Text, View, type TextInputInstance } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useUpdateProfile } from '@cms/api';
import { TextField } from '@/components/fields';
import { Button, InlineError } from '@/components/ui';
import { errorMessage } from '@/lib/errors';
import { colors } from '@/theme';
import { lockStyles as styles } from './LockScreen';
import { pinProblem, PIN_MAX_LENGTH, PIN_MIN_LENGTH } from './pin';
import { PinInput } from './PinInput';
import { useLock } from './LockProvider';

/** First run: advocate name + PIN (twice). */
export function SetupScreen() {
  const lock = useLock();
  const updateProfile = useUpdateProfile();
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pinRef = useRef<TextInputInstance>(null);
  const confirmRef = useRef<TextInputInstance>(null);

  const submit = async () => {
    if (!name.trim()) return setError('Enter your name.');
    const problem = pinProblem(pin, confirm);
    if (problem) return setError(problem);
    setError(null);
    setBusy(true);
    try {
      await updateProfile.mutateAsync({ full_name: name.trim() });
      await lock.completeSetup(pin);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <View style={styles.brand}>
            <View style={styles.logo}>
              <Ionicons name="briefcase" size={32} color={colors.onPrimary} />
            </View>
            <Text style={styles.title}>Welcome to Case Diary</Text>
            <Text style={styles.subtitle}>All your data stays on this phone. Set a PIN to protect it.</Text>
          </View>
          <View style={styles.card}>
            <TextField
              label="Your name"
              value={name}
              onChangeText={setName}
              placeholder="Adv. …"
              autoCapitalize="words"
              returnKeyType="next"
              onSubmitEditing={() => pinRef.current?.focus()}
              testID="setup-name"
            />
            <PinInput ref={pinRef} label={`New PIN (${PIN_MIN_LENGTH}–${PIN_MAX_LENGTH} digits)`} value={pin} onChangeText={setPin} onSubmitEditing={() => confirmRef.current?.focus()} testID="setup-pin" />
            <PinInput ref={confirmRef} label="Repeat PIN" value={confirm} onChangeText={setConfirm} onSubmitEditing={submit} testID="setup-pin-confirm" />
            <InlineError message={error} />
            <Button title="Start" icon="checkmark" onPress={submit} loading={busy} />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
