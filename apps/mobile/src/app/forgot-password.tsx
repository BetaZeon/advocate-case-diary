import { useState } from 'react';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { z } from 'zod';
import { useSendPasswordReset } from '@cms/api';
import { Screen } from '@/components/Screen';
import { TextField } from '@/components/fields';
import { Button, Card, InlineError } from '@/components/ui';
import { errorMessage } from '@/lib/errors';
import { useIsOnline } from '@/providers/NetworkProvider';
import { colors, font, spacing } from '@/theme';

const emailSchema = z.string().trim().email('Enter the email address of your account');

export default function ForgotPasswordScreen() {
  const online = useIsOnline();
  const reset = useSendPasswordReset();
  const [email, setEmail] = useState('');
  const [err, setErr] = useState<string | undefined>();

  const submit = () => {
    const r = emailSchema.safeParse(email);
    if (!r.success) return setErr(r.error.issues[0]?.message);
    setErr(undefined);
    // No redirectTo: the link opens the web portal's reset page configured in Supabase Auth (Site URL).
    reset.mutate({ email: r.data });
  };

  return (
    <Screen banners={false}>
      <ScrollView contentContainerStyle={{ padding: spacing.lg }} keyboardShouldPersistTaps="handled">
        <Card>
          {reset.isSuccess ? (
            <>
              <Text style={styles.title}>Check your email</Text>
              <Text style={styles.text}>
                If an account exists for {email.trim()}, a password reset link has been sent. Open it to choose a new password, then sign in here.
              </Text>
            </>
          ) : (
            <>
              <Text style={styles.text}>Enter your account email. We&apos;ll send you a link to reset your password.</Text>
              <TextField
                label="Email"
                value={email}
                onChangeText={setEmail}
                autoCapitalize="none"
                keyboardType="email-address"
                autoComplete="email"
                error={err}
                onSubmitEditing={submit}
              />
              <InlineError message={reset.error ? errorMessage(reset.error) : null} />
              <Button title="Send reset link" icon="mail-outline" onPress={submit} loading={reset.isPending} disabled={!online} style={{ marginTop: spacing.md }} />
            </>
          )}
        </Card>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: font.lg, fontWeight: '700', color: colors.text, marginBottom: spacing.sm },
  text: { fontSize: font.md, color: colors.textMuted, marginBottom: spacing.lg, lineHeight: 22 },
});
