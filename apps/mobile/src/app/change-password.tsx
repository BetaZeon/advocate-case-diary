import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text } from 'react-native';
import { useChangePassword } from '@cms/api';
import { changePasswordWithCurrentSchema } from '@cms/shared';
import { TextField } from '@/components/fields';
import { Screen } from '@/components/Screen';
import { Button, Card, InlineError } from '@/components/ui';
import { errorMessage } from '@/lib/errors';
import { useIsOnline } from '@/providers/NetworkProvider';
import { colors, font, spacing } from '@/theme';

type Field = 'current' | 'password' | 'confirm';

/**
 * Signed-in password change: the current password is re-verified (useChangePassword) before the update.
 * GoTrue then revokes the account's other sessions (e.g. the web portal), this device stays signed in.
 */
export default function ChangePasswordScreen() {
  const online = useIsOnline();
  const change = useChangePassword();
  const [values, setValues] = useState<Record<Field, string>>({ current: '', password: '', confirm: '' });
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const set = (k: Field) => (t: string) => setValues((v) => ({ ...v, [k]: t }));

  const submit = () => {
    const r = changePasswordWithCurrentSchema.safeParse(values);
    if (!r.success) {
      const e: Partial<Record<Field, string>> = {};
      for (const i of r.error.issues) e[i.path[0] as Field] ??= i.message;
      return setErrors(e);
    }
    setErrors({});
    change.mutate(
      { currentPassword: values.current, newPassword: values.password },
      {
        onSuccess: () => {
          Alert.alert('Password changed', 'Use the new password next time you sign in. Other signed-in devices and browsers have been signed out.');
          router.back();
        },
        onError: (e) => {
          if (/current password/i.test(e.message)) setErrors({ current: e.message });
        },
      },
    );
  };

  const serverError = change.error && !errors.current ? errorMessage(change.error) : null;

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: spacing.lg }} keyboardShouldPersistTaps="handled">
        <Card>
          <TextField
            label="Current password"
            value={values.current}
            onChangeText={set('current')}
            secureTextEntry
            autoCapitalize="none"
            autoComplete="current-password"
            error={errors.current}
          />
          <TextField
            label="New password"
            value={values.password}
            onChangeText={set('password')}
            secureTextEntry
            autoCapitalize="none"
            autoComplete="new-password"
            error={errors.password}
            hint="At least 8 characters"
          />
          <TextField
            label="Confirm new password"
            value={values.confirm}
            onChangeText={set('confirm')}
            secureTextEntry
            autoCapitalize="none"
            autoComplete="new-password"
            error={errors.confirm}
            onSubmitEditing={submit}
          />
          <InlineError message={serverError} />
          <Button title="Change password" icon="key-outline" onPress={submit} loading={change.isPending} disabled={!online} style={{ marginTop: spacing.md }} />
        </Card>
        <Text style={styles.note}>Changing your password signs you out on your other devices and browsers.</Text>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({ note: { color: colors.textMuted, fontSize: font.sm, marginTop: spacing.md } });
