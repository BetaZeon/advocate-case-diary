import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * Expo app config. Supabase URL / anon key come from EXPO_PUBLIC_* env vars
 * (apps/mobile/.env locally, EAS environment variables for cloud builds) and are inlined
 * into the JS bundle at build time — read them via src/lib/env.ts.
 */
const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
// Local/LAN development backends are plain http — Android blocks cleartext traffic by default.
const allowCleartext = supabaseUrl.startsWith('http://');

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'Case Diary',
  slug: 'case-diary',
  version: '1.0.0',
  orientation: 'portrait',
  icon: './assets/images/icon.png',
  scheme: 'cmsmobile',
  userInterfaceStyle: 'light',
  android: {
    package: 'com.advocate.casediary',
    versionCode: 1,
    adaptiveIcon: {
      backgroundColor: '#1E3A5F',
      foregroundImage: './assets/images/android-icon-foreground.png',
      backgroundImage: './assets/images/android-icon-background.png',
      monochromeImage: './assets/images/android-icon-monochrome.png',
    },
    permissions: ['android.permission.CAMERA'],
    blockedPermissions: [
      'android.permission.RECORD_AUDIO',
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
      'android.permission.READ_MEDIA_IMAGES',
      'android.permission.READ_MEDIA_VIDEO',
      'android.permission.READ_MEDIA_AUDIO',
    ],
    softwareKeyboardLayoutMode: 'resize',
    predictiveBackGestureEnabled: false,
  },
  ios: { bundleIdentifier: 'com.advocate.casediary', supportsTablet: false },
  plugins: [
    'expo-router',
    [
      'expo-splash-screen',
      { backgroundColor: '#1E3A5F', image: './assets/images/splash-icon.png', imageWidth: 160 },
    ],
    'expo-sharing',
    '@react-native-community/datetimepicker',
    ['expo-image-picker', { cameraPermission: 'Allow Case Diary to take photos of case documents.', microphonePermission: false }],
    'react-native-document-scanner-plugin',
    ['expo-build-properties', { android: { usesCleartextTraffic: allowCleartext } }],
    'expo-dev-client',
  ],
  extra: {
    supabaseUrl,
    eas: process.env.EAS_PROJECT_ID ? { projectId: process.env.EAS_PROJECT_ID } : undefined,
  },
});
