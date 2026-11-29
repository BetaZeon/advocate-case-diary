import { zodResolver } from '@hookform/resolvers/zod';
import { Ionicons } from '@expo/vector-icons';
import { Link } from 'expo-router';
import { useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { z } from 'zod';
import { isPhoneIdentifier, useSignIn } from '@cms/api';
import { loginSchema } from '@cms/shared';
import { OfflineBanner } from '@/components/OfflineBanner';
import { TextField } from '@/components/fields';
import { Button, InlineError } from '@/components/ui';
import { errorMessage } from '@/lib/errors';
import { useIsOnline } from '@/providers/NetworkProvider';
import { colors, font, radius, spacing } from '@/theme';

type LoginValues = z.input<typeof loginSchema>;

export default function LoginScreen() {
  const online = useIsOnline();
  const signIn = useSignIn();
  const [showPw, setShowPw] = useState(false);
  const { control, handleSubmit, formState } = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { identifier: '', password: '' },
  });
  const identifier = useWatch({ control, name: 'identifier' });
  const usingPhone = isPhoneIdentifier(identifier ?? '');

  const onSubmit = handleSubmit((v) => signIn.mutate({ identifier: v.identifier, password: v.password }));

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
      <OfflineBanner />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <View style={styles.brand}>
            <View style={styles.logo}>
              <Ionicons name="briefcase" size={34} color={colors.onPrimary} />
            </View>
            <Text style={styles.title}>Case Diary</Text>
            <Text style={styles.subtitle}>Advocate case management</Text>
          </View>
          <View style={styles.card}>
            <Controller
              control={control}
              name="identifier"
              render={({ field }) => (
                <TextField
                  label="Email or mobile number"
                  value={field.value}
                  onChangeText={field.onChange}
                  onBlur={field.onBlur}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="username"
                  keyboardType="email-address"
                  textContentType="username"
                  placeholder="advocate@example.com or 98765 43210"
                  error={formState.errors.identifier?.message}
                  hint={usingPhone ? 'Signing in with mobile number (+91 assumed)' : undefined}
                  returnKeyType="next"
                />
              )}
            />
            <Controller
              control={control}
              name="password"
              render={({ field }) => (
                <TextField
                  label="Password"
                  value={field.value}
                  onChangeText={field.onChange}
                  onBlur={field.onBlur}
                  secureTextEntry={!showPw}
                  autoCapitalize="none"
                  autoComplete="password"
                  textContentType="password"
                  error={formState.errors.password?.message}
                  returnKeyType="go"
                  onSubmitEditing={() => void onSubmit()}
                  right={
                    <Pressable onPress={() => setShowPw((s) => !s)} hitSlop={10} accessibilityLabel={showPw ? 'Hide password' : 'Show password'}>
                      <Ionicons name={showPw ? 'eye-off-outline' : 'eye-outline'} size={20} color={colors.textMuted} />
                    </Pressable>
                  }
                />
              )}
            />
            <InlineError message={signIn.error ? errorMessage(signIn.error) : null} />
            <Button title="Sign in" icon="log-in-outline" onPress={() => void onSubmit()} loading={signIn.isPending} disabled={!online} style={{ marginTop: spacing.md }} />
            <Link href="/forgot-password" asChild>
              <Pressable style={styles.link} accessibilityRole="link">
                <Text style={styles.linkText}>Forgot password?</Text>
              </Pressable>
            </Link>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.primary },
  scroll: { flexGrow: 1, justifyContent: 'center', padding: spacing.xl },
  brand: { alignItems: 'center', marginBottom: spacing.xl },
  logo: { width: 72, height: 72, borderRadius: 20, backgroundColor: colors.primaryDark, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.md },
  title: { fontSize: font.xxl, fontWeight: '800', color: colors.onPrimary },
  subtitle: { fontSize: font.md, color: '#C9D4E3', marginTop: 4 },
  card: { backgroundColor: colors.surface, borderRadius: radius.lg + 4, padding: spacing.xl },
  link: { minHeight: 44, alignItems: 'center', justifyContent: 'center', marginTop: spacing.sm },
  linkText: { color: colors.primary, fontWeight: '600', fontSize: font.md },
});
