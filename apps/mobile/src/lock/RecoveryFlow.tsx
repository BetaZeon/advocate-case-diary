import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Button, InlineError } from '@/components/ui';
import { errorMessage } from '@/lib/errors';
import { colors, radius, spacing } from '@/theme';
import { useLock } from './LockProvider';
import { lockColors, PRIMARY_HEIGHT, type } from './lockTheme';
import { formatRecoveryInput, formatWait, isValidRecoveryCode, pinProblem, PIN_MAX_LENGTH, PIN_MIN_LENGTH, type ResetTicket, type StartResetResult } from './pin';
import { PinInput } from './PinInput';
import { RecoveryCodeView } from './RecoveryCodeView';

type Step = 'choose' | 'code' | 'newPin' | 'showCode' | 'erase';

function failureText(r: Exclude<StartResetResult, { ok: true }> | { ok: false; reason: 'device_failed' }, what: string): string {
  switch (r.reason) {
    case 'locked':
      return `Too many wrong tries. Try again in ${formatWait(r.lockedUntil - Date.now())}.`;
    case 'wrong':
      return r.lockedUntil ? `That ${what} is not right. Try again in ${formatWait(r.lockedUntil - Date.now())}.` : `That ${what} is not right. Check it and try again.`;
    case 'not_set':
      return what === 'code' ? 'No recovery code was set up on this phone. Use another way below.' : 'No PIN is set.';
    default:
      return 'Your phone’s screen lock was not confirmed. Try again.';
  }
}

/** "Forgot PIN?" — rendered inside the lock screen (the user is still locked). */
export function RecoveryFlow({ onClose }: { onClose: () => void }) {
  const lock = useLock();
  const [step, setStep] = useState<Step>('choose');
  const [deviceOk, setDeviceOk] = useState<boolean | null>(null);
  const [ticket, setTicket] = useState<ResetTicket | null>(null);
  const [code, setCode] = useState('');
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [newCode, setNewCode] = useState<string | null>(null);
  const [eraseText, setEraseText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void lock.deviceLockAvailable().then(setDeviceOk);
  }, [lock]);

  const go = (s: Step) => {
    setError(null);
    setStep(s);
  };

  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const useDevice = () =>
    run(async () => {
      const r = await lock.startResetWithDevice();
      if (r.ok) {
        setTicket(r.ticket);
        go('newPin');
      } else setError(failureText(r, 'screen lock'));
    });

  const useCode = () =>
    run(async () => {
      if (!isValidRecoveryCode(code)) return setError('A recovery code has 12 letters and numbers, like ABCD-EFGH-JKMN.');
      const r = await lock.startResetWithCode(code);
      setCode('');
      if (r.ok) {
        setTicket(r.ticket);
        go('newPin');
      } else setError(failureText(r, 'code'));
    });

  const savePin = () =>
    run(async () => {
      const problem = pinProblem(pin, confirm);
      if (problem) return setError(problem);
      if (!ticket) return go('choose');
      const c = await lock.completeReset(ticket, pin);
      setPin('');
      setConfirm('');
      if (c) {
        setNewCode(c);
        go('showCode');
      } else lock.finishReset();
    });

  const erase = () =>
    run(async () => {
      if (eraseText.trim().toUpperCase() !== 'ERASE') return setError('Type the word ERASE in capital letters.');
      await lock.eraseAndStartAgain();
    });

  const back = step === 'choose' ? onClose : step === 'showCode' ? null : () => go('choose');

  return (
    <View style={s.wrap}>
      {back ? (
        <Pressable onPress={back} accessibilityRole="button" accessibilityLabel="Back" hitSlop={12} style={s.back}>
          <Ionicons name="chevron-back" size={24} color={colors.primary} />
          <Text style={s.backText}>{step === 'choose' ? 'Back to PIN' : 'Back'}</Text>
        </Pressable>
      ) : null}

      {step === 'choose' ? (
        <>
          <Text style={s.title} accessibilityRole="header">
            Forgot your PIN?
          </Text>
          <Text style={s.body}>Choose one of these ways to set a new PIN. Your cases and documents stay safe.</Text>
          {deviceOk ? (
            <Option
              icon="phone-portrait-outline"
              title="Unlock with your phone’s screen lock"
              text="Use the PIN, pattern, password or fingerprint you use to open this phone."
              onPress={useDevice}
              disabled={busy}
            />
          ) : null}
          <Option icon="key-outline" title="Use your recovery code" text="The 12-letter code you wrote down when you set up the app." onPress={() => go('code')} disabled={busy} />
          <Option icon="trash-outline" title="Erase and start again" text="Last resort. Deletes all data on this phone." onPress={() => go('erase')} danger disabled={busy} />
          <InlineError message={error} />
        </>
      ) : null}

      {step === 'code' ? (
        <>
          <Text style={s.title} accessibilityRole="header">
            Enter your recovery code
          </Text>
          <Text style={s.body}>Capital or small letters both work. You do not need to type the dashes.</Text>
          <Text style={s.label}>Recovery code</Text>
          <TextInput
            value={code}
            onChangeText={(t) => setCode(formatRecoveryInput(t))}
            autoCapitalize="characters"
            autoCorrect={false}
            autoComplete="off"
            spellCheck={false}
            placeholder="XXXX-XXXX-XXXX"
            placeholderTextColor="#64748B"
            accessibilityLabel="Recovery code"
            onSubmitEditing={useCode}
            autoFocus
            style={s.codeInput}
            testID="recovery-code-input"
          />
          <InlineError message={error} />
          <Button title="Check code" icon="checkmark" onPress={useCode} loading={busy} disabled={code.length < 4} style={{ minHeight: PRIMARY_HEIGHT }} />
        </>
      ) : null}

      {step === 'newPin' ? (
        <>
          <Text style={s.title} accessibilityRole="header">
            Set a new PIN
          </Text>
          <Text style={s.body}>Choose a PIN you will remember.</Text>
          <PinInput label={`New PIN (${PIN_MIN_LENGTH}–${PIN_MAX_LENGTH} digits)`} value={pin} onChangeText={setPin} autoFocus testID="reset-pin" />
          <PinInput label="Type the new PIN again" value={confirm} onChangeText={setConfirm} onSubmitEditing={savePin} testID="reset-pin-confirm" />
          <InlineError message={error} />
          <Button title="Save new PIN" icon="checkmark" onPress={savePin} loading={busy} style={{ minHeight: PRIMARY_HEIGHT }} />
        </>
      ) : null}

      {step === 'showCode' && newCode ? (
        <RecoveryCodeView
          code={newCode}
          title="Your new PIN is saved"
          intro="Here is your new recovery code. The old code no longer works."
          doneTitle="I’ve written it down — open the app"
          onDone={() => lock.finishReset()}
        />
      ) : null}

      {step === 'erase' ? (
        <>
          <Text style={s.title} accessibilityRole="header">
            Erase and start again?
          </Text>
          <View style={s.danger}>
            <Ionicons name="warning-outline" size={22} color={colors.danger} />
            <Text style={s.dangerText}>
              This deletes all cases and documents on this phone. You can then restore them from your Google Drive or a backup file.
            </Text>
          </View>
          <Text style={s.body}>Only do this if you cannot use your phone’s screen lock or your recovery code.</Text>
          <Text style={s.label}>Type ERASE to confirm</Text>
          <TextInput
            value={eraseText}
            onChangeText={setEraseText}
            autoCapitalize="characters"
            autoCorrect={false}
            accessibilityLabel="Type ERASE to confirm"
            style={s.textInput}
            testID="erase-confirm"
          />
          <InlineError message={error} />
          <Button title="Erase everything" icon="trash-outline" variant="danger" onPress={erase} loading={busy} disabled={eraseText.trim().toUpperCase() !== 'ERASE'} style={{ minHeight: PRIMARY_HEIGHT }} />
          <Button title="Cancel" variant="secondary" onPress={() => go('choose')} disabled={busy} />
        </>
      ) : null}
    </View>
  );
}

function Option({ icon, title, text, onPress, danger, disabled }: { icon: React.ComponentProps<typeof Ionicons>['name']; title: string; text: string; onPress: () => void; danger?: boolean; disabled?: boolean }) {
  const fg = danger ? colors.danger : colors.primary;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${text}`}
      android_ripple={{ color: 'rgba(0,0,0,0.08)' }}
      style={({ pressed }) => [s.option, pressed && { opacity: 0.85 }, disabled && { opacity: 0.6 }]}
    >
      <Ionicons name={icon} size={26} color={fg} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[s.optionTitle, { color: danger ? colors.danger : colors.text }]}>{title}</Text>
        <Text style={s.optionText}>{text}</Text>
      </View>
      <Ionicons name="chevron-forward" size={22} color={lockColors.textSecondary} />
    </Pressable>
  );
}

const s = StyleSheet.create({
  wrap: { gap: spacing.md },
  back: { flexDirection: 'row', alignItems: 'center', minHeight: 48, alignSelf: 'flex-start', gap: 2 },
  backText: { fontSize: type.body, fontWeight: '600', color: colors.primary },
  title: { fontSize: type.title, fontWeight: '700', color: colors.text },
  body: { fontSize: type.body, lineHeight: 25, color: lockColors.textSecondary },
  label: { fontSize: type.caption, fontWeight: '600', color: lockColors.textSecondary },
  option: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 72, padding: spacing.md, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, backgroundColor: colors.surface },
  optionTitle: { fontSize: type.bodyLarge, fontWeight: '600' },
  optionText: { fontSize: type.caption, color: lockColors.textSecondary },
  codeInput: {
    minHeight: 54,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    fontSize: 24,
    letterSpacing: 2,
    textAlign: 'center',
    color: colors.text,
    fontFamily: Platform.select({ android: 'monospace', default: 'monospace' }),
  },
  textInput: { minHeight: 54, borderWidth: 1.5, borderColor: colors.borderStrong, borderRadius: radius.md, backgroundColor: colors.surface, fontSize: type.body, paddingHorizontal: spacing.md, color: colors.text },
  danger: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start', backgroundColor: lockColors.dangerSoft, borderRadius: radius.md, padding: spacing.md },
  dangerText: { flex: 1, fontSize: type.body, fontWeight: '600', color: colors.text },
});
