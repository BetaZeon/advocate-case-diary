import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import { BackHandler, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, View, type TextInputInstance } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { getProfile, useCmsClient, useUpdateProfile } from '@cms/api';
import { isDriveConfigured } from '@/backup/config';
import type { RestoreResult } from '@/backup/fileBackup';
import { disconnectGoogle } from '@/backup/google';
import { readStatus } from '@/backup/status';
import { TextField } from '@/components/fields';
import { Button, InlineError } from '@/components/ui';
import { errorMessage } from '@/lib/errors';
import { queryClient } from '@/lib/queryClient';
import { colors, spacing } from '@/theme';
import { lockStyles as styles } from './LockScreen';
import { PRIMARY_HEIGHT, type } from './lockTheme';
import { RecoveryCodeView } from './RecoveryCodeView';
import { pinProblem, PIN_MAX_LENGTH, PIN_MIN_LENGTH } from './pin';
import { PinInput } from './PinInput';
import { useLock } from './LockProvider';
import { prefillName, restoredSummary, restoreOptions, shouldForgetGoogleOnSetup } from './restoreChoices';
import { BigChoice, RestoreSetup } from './RestoreSetup';

/** 'choose' → 'fresh' (name + PIN) or 'restore' (RestoreSetup) → 'restored' (name + PIN, data already back). */
type Mode = 'choose' | 'fresh' | 'restore' | 'restored';

/**
 * First run (no PIN yet): "I'm new — start fresh" or "I've used Case Diary before — bring my data back".
 * Both end with the name + PIN form and the recovery code to write down.
 */
export function SetupScreen() {
  const lock = useLock();
  const client = useCmsClient();
  // A restore that finished before the app was closed (PIN not set yet): go straight to the PIN step.
  const [mode, setMode] = useState<Mode>(() => (readStatus().lastRestoreAt ? 'restored' : 'choose'));
  const [summary, setSummary] = useState<string | null>(null);
  const [name, setName] = useState('');
  const opts = restoreOptions({ driveConfigured: isDriveConfigured(), erased: lock.erased });

  useEffect(() => {
    // A Google sign-in left over from an abandoned restore would back up an empty diary over the real backups.
    if (isDriveConfigured() && shouldForgetGoogleOnSetup(readStatus())) void disconnectGoogle().catch(() => undefined);
  }, []);

  useEffect(() => {
    if (mode !== 'restored' || name) return;
    // Prefill the advocate's name from the restored data.
    void getProfile(client)
      .then((p) => setName((n) => n || prefillName(p)))
      .catch(() => undefined);
    // Only when entering this mode.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  useEffect(() => {
    if (mode !== 'fresh') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setMode('choose');
      return true;
    });
    return () => sub.remove();
  }, [mode]);

  const onRestored = async (r: RestoreResult) => {
    setSummary(restoredSummary(r));
    await queryClient.invalidateQueries().catch(() => undefined);
    try {
      setName(prefillName(await getProfile(client)));
    } catch {
      // the name field stays empty
    }
    setMode('restored');
  };

  if (mode === 'fresh' || mode === 'restored') {
    return (
      <PinSetup
        name={name}
        setName={setName}
        restored={mode === 'restored'}
        summary={summary}
        onBack={mode === 'fresh' ? () => setMode('choose') : null}
      />
    );
  }

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        {mode === 'restore' ? (
          <View style={styles.card}>
            <RestoreSetup onBack={() => setMode('choose')} onRestored={onRestored} />
          </View>
        ) : (
          <>
            <View style={styles.brand}>
              <View style={styles.logo}>
                <Ionicons name="briefcase" size={32} color={colors.onPrimary} />
              </View>
              <Text style={styles.title}>Welcome to Case Diary</Text>
              <Text style={styles.subtitle}>All your data stays on this phone. How do you want to start?</Text>
            </View>
            {opts.erasedHint ? (
              <View style={styles.info}>
                <Ionicons name="cloud-download-outline" size={22} color={colors.primary} />
                <Text style={styles.infoText}>{opts.erasedHint}</Text>
              </View>
            ) : null}
            <View style={local.choices}>
              <BigChoice icon="sparkles-outline" title="I’m new — start fresh" text="Set up Case Diary with no cases yet." onPress={() => setMode('fresh')} testID="setup-fresh" />
              <BigChoice
                icon="cloud-download-outline"
                title="I’ve used Case Diary before — bring my data back"
                text="Put your cases and documents back from Google Drive or a backup file."
                onPress={() => setMode('restore')}
                testID="setup-restore"
              />
            </View>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

/** Name + PIN (twice), then the recovery code. Used for a fresh start and after a restore. */
function PinSetup({
  name,
  setName,
  restored,
  summary,
  onBack,
}: {
  name: string;
  setName: (n: string) => void;
  restored: boolean;
  summary: string | null;
  onBack: (() => void) | null;
}) {
  const lock = useLock();
  const updateProfile = useUpdateProfile();
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState<string | null>(null);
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
      setCode(lock.newRecoveryCode());
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (code) {
    return (
      <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
        <ScrollView contentContainerStyle={styles.scroll}>
          <View style={styles.card}>
            <RecoveryCodeView
              code={code}
              intro="If you ever forget your PIN, this code lets you set a new one without losing your cases."
              doneTitle={restored ? 'I’ve written it down — open my cases' : 'I’ve written it down'}
              onDone={async () => {
                try {
                  await lock.completeSetup(pin, code);
                } catch (e) {
                  setCode(null);
                  setError(errorMessage(e));
                }
              }}
            />
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          {onBack ? (
            <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel="Back" hitSlop={12} style={local.back}>
              <Ionicons name="chevron-back" size={24} color={colors.primary} />
              <Text style={local.backText}>Back</Text>
            </Pressable>
          ) : null}
          <View style={styles.brand}>
            <View style={styles.logo}>
              <Ionicons name={restored ? 'checkmark' : 'briefcase'} size={32} color={colors.onPrimary} />
            </View>
            <Text style={styles.title}>{restored ? 'Set a PIN for this phone' : 'Welcome to Case Diary'}</Text>
            <Text style={styles.subtitle}>{restored ? 'Your data is on this phone now. Set a PIN to protect it.' : 'All your data stays on this phone. Set a PIN to protect it.'}</Text>
          </View>
          {restored ? (
            <View style={local.success} accessibilityLiveRegion="polite">
              <Ionicons name="checkmark-circle" size={24} color={colors.success} />
              <Text style={local.successText}>{summary ?? 'Your data is back.'}</Text>
            </View>
          ) : null}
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
            <Button title="Next" icon="arrow-forward" onPress={submit} loading={busy} style={{ minHeight: PRIMARY_HEIGHT }} />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const local = StyleSheet.create({
  choices: { gap: spacing.md },
  back: { flexDirection: 'row', alignItems: 'center', minHeight: 48, alignSelf: 'flex-start', gap: 2, marginBottom: -spacing.md },
  backText: { fontSize: type.body, fontWeight: '600', color: colors.primary },
  success: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, backgroundColor: colors.successSoft, borderRadius: 12, padding: spacing.md },
  successText: { flex: 1, fontSize: type.body, fontWeight: '600', color: colors.text },
});
