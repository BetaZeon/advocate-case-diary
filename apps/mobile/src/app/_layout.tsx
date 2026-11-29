import { QueryClientProvider } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { CmsClientProvider, useSession } from '@cms/api';
import { cmsClient } from '@/lib/client';
import { isConfigured } from '@/lib/env';
import { queryClient } from '@/lib/queryClient';
import { NetworkProvider } from '@/providers/NetworkProvider';
import { UploadQueueProvider } from '@/providers/UploadQueueProvider';
import { SessionTimeout } from '@/session/SessionTimeout';
import { colors, font, spacing } from '@/theme';

void SplashScreen.preventAutoHideAsync();

const stackScreenOptions = {
  headerStyle: { backgroundColor: colors.primary },
  headerTintColor: colors.onPrimary,
  headerTitleStyle: { fontWeight: '700' as const },
  contentStyle: { backgroundColor: colors.bg },
};

function RootNavigator() {
  const { session, isLoading } = useSession();
  const signedIn = !!session;

  useEffect(() => {
    if (!isLoading) void SplashScreen.hideAsync();
  }, [isLoading]);

  if (isLoading) return null;

  return (
    <UploadQueueProvider enabled={signedIn}>
      <SessionTimeout enabled={signedIn}>
        <Stack screenOptions={stackScreenOptions}>
          <Stack.Protected guard={!signedIn}>
            <Stack.Screen name="login" options={{ headerShown: false }} />
            <Stack.Screen name="forgot-password" options={{ title: 'Reset password' }} />
          </Stack.Protected>
          {/* Reachable signed in or out: the recovery link itself creates the session. */}
          <Stack.Screen name="reset-password" options={{ title: 'Set new password' }} />
          <Stack.Protected guard={signedIn}>
            <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
            <Stack.Screen name="case/new" options={{ title: 'New case' }} />
            <Stack.Screen name="case/[id]/index" options={{ title: 'Case' }} />
            <Stack.Screen name="case/[id]/edit" options={{ title: 'Edit case' }} />
            <Stack.Screen name="case/[id]/scan" options={{ title: 'Scan document' }} />
            <Stack.Screen name="document/[id]" options={{ title: 'Document' }} />
            <Stack.Screen name="companies/index" options={{ title: 'Companies' }} />
            <Stack.Screen name="companies/new" options={{ title: 'New company' }} />
            <Stack.Screen name="companies/[id]" options={{ title: 'Company' }} />
            <Stack.Screen name="reports" options={{ title: 'Reports' }} />
            <Stack.Screen name="archived" options={{ title: 'Archived / Closed' }} />
            <Stack.Screen name="settings" options={{ title: 'Settings' }} />
            <Stack.Screen name="change-password" options={{ title: 'Change password' }} />
            <Stack.Screen name="uploads" options={{ title: 'Uploads' }} />
          </Stack.Protected>
        </Stack>
      </SessionTimeout>
    </UploadQueueProvider>
  );
}

function NotConfigured() {
  useEffect(() => {
    void SplashScreen.hideAsync();
  }, []);
  return (
    <View style={styles.nc}>
      <Text style={styles.ncTitle}>App not configured</Text>
      <Text style={styles.ncText}>
        Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY in apps/mobile/.env (see .env.example) and restart the bundler.
      </Text>
    </View>
  );
}

export default function RootLayout() {
  return (
    <QueryClientProvider client={queryClient}>
      <CmsClientProvider client={cmsClient}>
        <NetworkProvider>
          <StatusBar style="light" />
          {isConfigured ? <RootNavigator /> : <NotConfigured />}
        </NetworkProvider>
      </CmsClientProvider>
    </QueryClientProvider>
  );
}

const styles = StyleSheet.create({
  nc: { flex: 1, justifyContent: 'center', padding: spacing.xl, backgroundColor: colors.bg },
  ncTitle: { fontSize: font.xl, fontWeight: '700', color: colors.text, marginBottom: spacing.sm },
  ncText: { fontSize: font.md, color: colors.textMuted },
});
