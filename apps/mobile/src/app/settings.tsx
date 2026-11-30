import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { useProfile, useSettings, useUpdateProfile, useUpdateSettings } from '@cms/api';
import { DEFAULT_REMINDER_THRESHOLDS, settingsSchema, type AppSettings, type Profile } from '@cms/shared';
import { BackupWarningCard } from '@/components/BackupWarningCard';
import { SwitchRow, TextField } from '@/components/fields';
import { Screen } from '@/components/Screen';
import { Button, Card, Divider, ErrorState, InlineError, ListRow, LoadingView, Notice, SectionTitle } from '@/components/ui';
import { errorMessage } from '@/lib/errors';
import { useLock } from '@/lock/LockProvider';
import { colors, font, spacing } from '@/theme';

type Key = 'vakalatnama_days' | 'jawabdawa_sent_days' | 'registration_days';
const FIELDS: { key: Key; label: string; hint: string }[] = [
  { key: 'vakalatnama_days', label: 'Vakalatnama: days before overdue', hint: 'Overdue when not received this many days after the appointment date.' },
  { key: 'jawabdawa_sent_days', label: 'Jawabdawa: days before overdue', hint: 'Overdue when not sent after appointment / signed copy not received after sending.' },
  { key: 'registration_days', label: 'Registration: days before overdue', hint: 'Overdue when the registered case is not received this many days after sending.' },
];

export default function SettingsScreen() {
  const settings = useSettings();
  if (settings.isPending) return <LoadingView />;
  if (settings.isError) return <ErrorState message={errorMessage(settings.error)} onRetry={() => void settings.refetch()} />;
  return <SettingsForm key={settings.data.owner_id} initial={settings.data} />;
}

/** Advocate profile (shown on the dashboard, reports and the web portal). */
function ProfileSection() {
  const profile = useProfile();
  if (profile.isPending) return <LoadingView />;
  if (profile.isError) return <InlineError message={errorMessage(profile.error)} />;
  return <ProfileForm key={`${profile.data.full_name}|${profile.data.email}|${profile.data.phone}`} initial={profile.data} />;
}

function ProfileForm({ initial }: { initial: Profile }) {
  const update = useUpdateProfile();
  const [v, setV] = useState({ full_name: initial.full_name ?? '', email: initial.email ?? '', phone: initial.phone ?? '' });
  const [saved, setSaved] = useState(false);
  const dirty = v.full_name !== (initial.full_name ?? '') || v.email !== (initial.email ?? '') || v.phone !== (initial.phone ?? '');
  const set = (k: keyof typeof v) => (t: string) => {
    setSaved(false);
    setV((x) => ({ ...x, [k]: t }));
  };
  const save = () => {
    setSaved(false);
    update.mutate(
      { full_name: v.full_name.trim() || null, email: v.email.trim() || null, phone: v.phone.trim() || null },
      { onSuccess: () => setSaved(true) },
    );
  };
  return (
    <>
      <SectionTitle title="Profile" />
      <Card>
        <TextField label="Name" value={v.full_name} onChangeText={set('full_name')} autoCapitalize="words" maxLength={120} />
        <TextField label="Email" value={v.email} onChangeText={set('email')} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} maxLength={200} />
        <TextField label="Mobile number" value={v.phone} onChangeText={set('phone')} keyboardType="phone-pad" maxLength={25} hint="10-digit numbers are saved as +91." />
        <InlineError message={update.error ? errorMessage(update.error) : null} />
        {saved ? <Notice tone="success" title="Your profile is saved." style={{ marginTop: spacing.sm }} /> : null}
        <Button title="Save profile" icon="person-outline" variant="secondary" fullWidth onPress={save} loading={update.isPending} disabled={!dirty} style={{ marginTop: spacing.sm }} />
      </Card>
    </>
  );
}

/** PIN, fingerprint and the recovery code. */
function SecuritySection() {
  const lock = useLock();
  return (
    <>
      <SectionTitle title="Security" subtitle="The app locks when it starts and after 30 minutes without use." />
      <Card style={{ paddingVertical: 0, paddingHorizontal: 0 }}>
        <ListRow icon="keypad-outline" label="Change PIN" description="Choose a new 4 to 6 digit PIN" onPress={() => router.push('/change-pin')} />
        <View style={{ paddingHorizontal: spacing.lg }}>
          <SwitchRow
            label="Unlock with fingerprint"
            description={lock.biometricAvailable ? 'Your PIN still works, and is needed after 5 wrong attempts.' : 'No fingerprint is enrolled on this phone.'}
            value={lock.biometricEnabled}
            onChange={(on) => void lock.setBiometricEnabled(on)}
            disabled={!lock.biometricAvailable}
          />
        </View>
        <Divider style={{ marginVertical: 0 }} />
        <ListRow
          icon="key-outline"
          label="Recovery code"
          description="Use it to unlock the app if you forget your PIN"
          onPress={() => router.push('/recovery-code' as Href)}
          last
          testID="settings-recovery-code"
        />
      </Card>
    </>
  );
}

function SettingsForm({ initial }: { initial: AppSettings }) {
  const update = useUpdateSettings();
  const [values, setValues] = useState<Record<Key, string>>(() => ({
    vakalatnama_days: String(initial.vakalatnama_days),
    jawabdawa_sent_days: String(initial.jawabdawa_sent_days),
    registration_days: String(initial.registration_days),
  }));
  const [errors, setErrors] = useState<Partial<Record<Key, string>>>({});
  const [saved, setSaved] = useState(false);

  const save = () => {
    setSaved(false);
    const r = settingsSchema.safeParse(values);
    if (!r.success) {
      const e: Partial<Record<Key, string>> = {};
      for (const i of r.error.issues) e[i.path[0] as Key] ??= 'Type a number of days from 1 to 365.';
      return setErrors(e);
    }
    setErrors({});
    update.mutate(r.data, { onSuccess: () => setSaved(true) });
  };

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: spacing.lg }} keyboardShouldPersistTaps="handled">
        <BackupWarningCard />
        <ProfileSection />
        <SecuritySection />
        <SectionTitle title="Reminders" subtitle="How many days before a case is marked overdue" />
        <Card>
          {FIELDS.map((f) => (
            <TextField
              key={f.key}
              label={f.label}
              value={values[f.key]}
              onChangeText={(t) => setValues((v) => ({ ...v, [f.key]: t.replace(/[^0-9]/g, '') }))}
              keyboardType="number-pad"
              maxLength={3}
              hint={`${f.hint} Default ${DEFAULT_REMINDER_THRESHOLDS[f.key]}.`}
              error={errors[f.key]}
            />
          ))}
        </Card>
        <Text style={styles.note}>Overdue cases are shown on the Home screen, and the daily reminders use these numbers.</Text>
        <InlineError message={update.error ? errorMessage(update.error) : null} />
        {saved ? <Notice tone="success" title="Reminder settings are saved." style={{ marginTop: spacing.sm }} /> : null}
        <Button title="Save reminder settings" icon="checkmark" fullWidth onPress={save} loading={update.isPending} style={{ marginTop: spacing.md }} />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  note: { color: colors.textMuted, fontSize: font.caption, marginVertical: spacing.md },
});
