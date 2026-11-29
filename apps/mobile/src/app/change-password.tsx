import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, ScrollView } from 'react-native';
import { useUpdatePassword } from '@cms/api';
import { changePasswordSchema } from '@cms/shared';
import { TextField } from '@/components/fields';
import { Screen } from '@/components/Screen';
import { Button, Card, InlineError } from '@/components/ui';
import { errorMessage } from '@/lib/errors';
import { useIsOnline } from '@/providers/NetworkProvider';
import { spacing } from '@/theme';

export default function ChangePasswordScreen() {
  const online = useIsOnline();
  const update = useUpdatePassword();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<{ password?: string; confirm?: string }>({});

  const submit = () => {
    const r = changePasswordSchema.safeParse({ password, confirm });
    if (!r.success) {
      const e: { password?: string; confirm?: string } = {};
      for (const i of r.error.issues) {
        const k = i.path[0] as 'password' | 'confirm';
        e[k] ??= k === 'password' ? 'At least 8 characters' : i.message;
      }
      return setErrors(e);
    }
    setErrors({});
    update.mutate(password, {
      onSuccess: () => {
        Alert.alert('Password changed', 'Use the new password next time you sign in.');
        router.back();
      },
    });
  };

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: spacing.lg }} keyboardShouldPersistTaps="handled">
        <Card>
          <TextField label="New password" value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoComplete="new-password" error={errors.password} hint="At least 8 characters" />
          <TextField label="Confirm new password" value={confirm} onChangeText={setConfirm} secureTextEntry autoCapitalize="none" autoComplete="new-password" error={errors.confirm} onSubmitEditing={submit} />
          <InlineError message={update.error ? errorMessage(update.error) : null} />
          <Button title="Change password" icon="key-outline" onPress={submit} loading={update.isPending} disabled={!online} style={{ marginTop: spacing.md }} />
        </Card>
      </ScrollView>
    </Screen>
  );
}
