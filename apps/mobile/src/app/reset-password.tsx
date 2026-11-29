import { Ionicons } from '@expo/vector-icons';
import * as Linking from 'expo-linking';
import { router, Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { toCmsError, useCmsClient, useSession, useUpdatePassword } from '@cms/api';
import { changePasswordSchema } from '@cms/shared';
import { parseRecoveryLink } from '@/auth/recoveryLink';
import { TextField } from '@/components/fields';
import { Screen } from '@/components/Screen';
import { Button, Card, InlineError, LoadingView } from '@/components/ui';
import { errorMessage } from '@/lib/errors';
import { useIsOnline } from '@/providers/NetworkProvider';
import { colors, font, spacing } from '@/theme';

type Phase = { name: 'verifying' } | { name: 'form' } | { name: 'error'; message: string } | { name: 'done' };

/**
 * Target of the password-reset email (redirectTo cmsmobile://reset-password). Establishes the recovery
 * session from the link (implicit: #access_token/#refresh_token → setSession; PKCE: ?code → exchangeCodeForSession),
 * then lets the advocate choose a new password (updatePassword — the recovery flow, no current password).
 */
export default function ResetPasswordScreen() {
  const client = useCmsClient();
  const url = Linking.useLinkingURL();
  const [phase, setPhase] = useState<Phase>({ name: 'verifying' });
  const [handledUrl, setHandledUrl] = useState<string | null>(null);

  useEffect(() => {
    if (url === handledUrl) return;
    let cancelled = false;
    const link = parseRecoveryLink(url);
    const finish = (p: Phase) => {
      if (cancelled) return;
      setHandledUrl(url);
      setPhase(p);
    };
    void (async () => {
      try {
        if (link.kind === 'error') return finish({ name: 'error', message: link.message });
        if (link.kind === 'tokens') {
          const { error } = await client.auth.setSession({ access_token: link.accessToken, refresh_token: link.refreshToken });
          if (error) throw error;
          return finish({ name: 'form' });
        }
        if (link.kind === 'code') {
          const { error } = await client.auth.exchangeCodeForSession(link.code);
          if (error) throw error;
          return finish({ name: 'form' });
        }
        // No tokens in the URL (e.g. screen re-opened): allow it only with a session from an earlier link.
        const { data } = await client.auth.getSession();
        finish(
          data.session
            ? { name: 'form' }
            : { name: 'error', message: 'Open the password reset link from your email on this phone, or request a new one.' },
        );
      } catch (e) {
        finish({ name: 'error', message: `This reset link could not be used: ${toCmsError(e).message} Request a new one.` });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [client, url, handledUrl]);

  return (
    <Screen banners={false}>
      <Stack.Screen options={{ title: phase.name === 'done' ? 'Password updated' : 'Set new password' }} />
      {phase.name === 'verifying' ? <LoadingView label="Checking reset link…" /> : null}
      {phase.name === 'error' ? <LinkError message={phase.message} /> : null}
      {phase.name === 'form' ? <NewPasswordForm onDone={() => setPhase({ name: 'done' })} /> : null}
      {phase.name === 'done' ? <Done /> : null}
    </Screen>
  );
}

function LinkError({ message }: { message: string }) {
  const { session } = useSession();
  return (
    <ScrollView contentContainerStyle={styles.scroll}>
      <Card style={styles.center}>
        <Ionicons name="alert-circle-outline" size={44} color={colors.danger} />
        <Text style={styles.title}>Reset link not valid</Text>
        <Text style={styles.text}>{message}</Text>
        {session ? (
          <Button title="Back to the app" icon="arrow-back" onPress={() => router.replace('/')} style={styles.fullWidth} />
        ) : (
          <>
            <Button title="Request a new link" icon="mail-outline" onPress={() => router.replace('/forgot-password')} style={styles.fullWidth} />
            <Button title="Back to sign in" variant="ghost" onPress={() => router.replace('/')} style={styles.fullWidth} />
          </>
        )}
      </Card>
    </ScrollView>
  );
}

function NewPasswordForm({ onDone }: { onDone: () => void }) {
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
    update.mutate(password, { onSuccess: onDone });
  };

  return (
    <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
      <Card>
        <Text style={styles.text}>Choose a new password for your account.</Text>
        <TextField
          label="New password"
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoCapitalize="none"
          autoComplete="new-password"
          error={errors.password}
          hint="At least 8 characters"
        />
        <TextField
          label="Confirm new password"
          value={confirm}
          onChangeText={setConfirm}
          secureTextEntry
          autoCapitalize="none"
          autoComplete="new-password"
          error={errors.confirm}
          onSubmitEditing={submit}
        />
        <InlineError message={update.error ? errorMessage(update.error) : null} />
        <Button title="Save new password" icon="key-outline" onPress={submit} loading={update.isPending} disabled={!online} style={{ marginTop: spacing.md }} />
      </Card>
    </ScrollView>
  );
}

function Done() {
  return (
    <ScrollView contentContainerStyle={styles.scroll}>
      <Card style={styles.center}>
        <View style={styles.okIcon}>
          <Ionicons name="checkmark" size={36} color={colors.onPrimary} />
        </View>
        <Text style={styles.title}>Password updated</Text>
        <Text style={styles.text}>Your new password is active and you are signed in. Use it next time you sign in on any device.</Text>
        <Button title="Continue" icon="arrow-forward" onPress={() => router.replace('/')} style={styles.fullWidth} />
      </Card>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: spacing.lg },
  center: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xl },
  title: { fontSize: font.xl, fontWeight: '700', color: colors.text, textAlign: 'center' },
  text: { fontSize: font.md, color: colors.textMuted, marginBottom: spacing.md, lineHeight: 22, textAlign: 'left' },
  fullWidth: { alignSelf: 'stretch' },
  okIcon: { width: 64, height: 64, borderRadius: 32, backgroundColor: colors.success, alignItems: 'center', justifyContent: 'center' },
});
