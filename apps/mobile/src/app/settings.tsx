import { useState } from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { useProfile, useSetProfilePhone, useSettings, useUpdateSettings } from '@cms/api';
import { DEFAULT_REMINDER_THRESHOLDS, profilePhoneSchema, settingsSchema, type AppSettings } from '@cms/shared';
import { TextField } from '@/components/fields';
import { Screen } from '@/components/Screen';
import { Button, Card, ErrorState, InlineError, LoadingView, SectionTitle } from '@/components/ui';
import { errorMessage } from '@/lib/errors';
import { useIsOnline } from '@/providers/NetworkProvider';
import { colors, font, spacing } from '@/theme';

type Key = 'vakalatnama_days' | 'jawabdawa_sent_days' | 'registration_days';
const FIELDS: { key: Key; label: string; hint: string }[] = [
  { key: 'vakalatnama_days', label: 'Vakalatnama pending (days)', hint: 'Overdue when not received this many days after the appointment date.' },
  { key: 'jawabdawa_sent_days', label: 'Jawabdawa (days)', hint: 'Overdue when not sent after appointment / signed copy not received after sending.' },
  { key: 'registration_days', label: 'Registration pending (days)', hint: 'Overdue when the registered case is not received this many days after sending.' },
];

export default function SettingsScreen() {
  const settings = useSettings();
  if (settings.isPending) return <LoadingView />;
  if (settings.isError) return <ErrorState message={errorMessage(settings.error)} onRetry={() => void settings.refetch()} />;
  return <SettingsForm key={settings.data.owner_id} initial={settings.data} />;
}

/** Mobile number used for phone + password sign-in (rpc set_profile_phone; normalised to +91… by the DB). */
function PhoneSection() {
  const profile = useProfile();
  if (profile.isPending) return <LoadingView />;
  if (profile.isError) return <InlineError message={errorMessage(profile.error)} />;
  return <PhoneForm initial={profile.data?.phone ?? ''} />;
}

function PhoneForm({ initial }: { initial: string }) {
  const online = useIsOnline();
  const setPhone = useSetProfilePhone();
  const [phone, setPhoneValue] = useState(initial);
  const [error, setError] = useState<string | undefined>();
  const [saved, setSaved] = useState<string | null>(null);

  const save = () => {
    setSaved(null);
    const r = profilePhoneSchema.safeParse({ phone });
    if (!r.success) return setError(r.error.issues[0]?.message ?? 'Enter a valid mobile number');
    setError(undefined);
    setPhone.mutate(r.data.phone || null, {
      onSuccess: (stored) => {
        setPhoneValue(stored ?? '');
        setSaved(stored ? `Saved as ${stored}. You can now sign in with this number.` : 'Mobile number removed.');
      },
    });
  };

  return (
    <>
      <SectionTitle title="Mobile number (sign-in)" />
      <Card>
        <TextField
          label="Mobile number"
          value={phone}
          onChangeText={(t) => {
            setPhoneValue(t);
            setSaved(null);
          }}
          keyboardType="phone-pad"
          autoComplete="tel"
          placeholder="e.g. 98765 43210"
          maxLength={25}
          error={error}
          hint="10-digit numbers are saved as +91. Leave empty to remove phone sign-in."
        />
        <InlineError message={setPhone.error ? errorMessage(setPhone.error) : null} />
        {saved ? <Text style={styles.saved}>{saved}</Text> : null}
        <Button
          title="Save mobile number"
          icon="call-outline"
          variant="secondary"
          onPress={save}
          loading={setPhone.isPending}
          disabled={!online || phone.trim() === initial.trim()}
          style={{ marginTop: spacing.sm }}
        />
      </Card>
    </>
  );
}

function SettingsForm({ initial }: { initial: AppSettings }) {
  const online = useIsOnline();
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
      for (const i of r.error.issues) e[i.path[0] as Key] ??= 'Enter a whole number from 1 to 365';
      return setErrors(e);
    }
    setErrors({});
    update.mutate(r.data, { onSuccess: () => setSaved(true) });
  };

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: spacing.lg }} keyboardShouldPersistTaps="handled">
        <PhoneSection />
        <SectionTitle title="Reminder thresholds" />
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
        <Text style={styles.note}>Overdue items appear on the dashboard and the daily overdue notifications use these values.</Text>
        <InlineError message={update.error ? errorMessage(update.error) : null} />
        {saved ? <Text style={styles.saved}>Settings saved.</Text> : null}
        <Button title="Save" icon="checkmark" onPress={save} loading={update.isPending} disabled={!online} style={{ marginTop: spacing.md }} />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  note: { color: colors.textMuted, fontSize: font.sm, marginVertical: spacing.md },
  saved: { color: colors.success, fontWeight: '600', marginTop: spacing.sm },
});
