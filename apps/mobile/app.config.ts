import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * Expo app config — phone-server edition. No backend URL: the phone itself is the backend (SQLite via @cms/engine)
 * and serves the web portal on the LAN/hotspot (modules/local-server).
 */

const EAS_PROJECT_ID = 'a09482ec-769a-4326-9aa0-2b6becedd74d';

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  owner: 'betazeon',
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
    permissions: ['android.permission.CAMERA', 'android.permission.USE_BIOMETRIC', 'android.permission.POST_NOTIFICATIONS'],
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
  /**
   * Over-the-air updates (EAS Update, channel "production"). The runtime version is a fingerprint of the native
   * project, so an update only reaches APKs whose native code it was built for; native changes need a new APK.
   * Updates are code-signed: phones reject any update not signed with signing/updates-keys/private-key.pem.
   */
  runtimeVersion: { policy: 'fingerprint' },
  updates: {
    url: `https://u.expo.dev/${EAS_PROJECT_ID}`,
    requestHeaders: { 'expo-channel-name': 'production' },
    checkAutomatically: 'ON_LOAD',
    fallbackToCacheTimeout: 0,
    codeSigningCertificate: './certs/certificate.pem',
    codeSigningMetadata: { keyid: 'main', alg: 'rsa-v1_5-sha256' },
  },
  ios: { bundleIdentifier: 'com.advocate.casediary', supportsTablet: false },
  plugins: [
    'expo-router',
    [
      'expo-splash-screen',
      { backgroundColor: '#1E3A5F', image: './assets/images/splash-icon.png', imageWidth: 160 },
    ],
    'expo-sharing',
    'expo-sqlite',
    'expo-secure-store',
    ['expo-local-authentication', { faceIDPermission: false }],
    ['expo-notifications', { color: '#1E3A5F' }],
    'expo-background-task',
    '@react-native-community/datetimepicker',
    ['expo-image-picker', { cameraPermission: 'Allow Case Diary to take photos of case documents.', microphonePermission: false }],
    'react-native-document-scanner-plugin',
    // Keep the web portal's _next/ assets (aapt drops dirs starting with _ by default).
    './plugins/withWebAssets',
    './plugins/withReleaseSigning',
    './plugins/withGradleMemory',
    // Dev builds load JS from Metro over http; release builds only *serve* http (the server side is unaffected).
    [
      'expo-build-properties',
      {
        android: {
          usesCleartextTraffic: process.env.APP_VARIANT === 'development',
          // R8 (release minify) strips the no-arg constructor of WorkManager's Room database, which
          // expo-background-task pulls in → crash at app start (NoSuchMethodException WorkDatabase_Impl.<init>).
          extraProguardRules: '-keep class * extends androidx.room.RoomDatabase { <init>(); }',
        },
      },
    ],
    'expo-dev-client',
    // Backup: Google Sign-In for the Drive backup (src/backup). Android needs no options; the OAuth clients are
    // configured in Google Cloud (README → "Google Drive backup setup") and the Web client id comes from
    // EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID. The background task plugin ('expo-background-task') is listed above.
    '@react-native-google-signin/google-signin',
  ],
  extra: {
    // Backup: Google OAuth *Web* client id (empty → "Google Drive backup is not set up in this build").
    // Web OAuth client of the Google Cloud project advocate-case-diary-516317 (public value, not a secret).
    googleWebClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ?? '514584622831-9r7lvqd26a6kubp9kg4apedkll0m95i7.apps.googleusercontent.com',
    // Expo project @betazeon/case-diary (EAS Update for over-the-air updates).
    eas: { projectId: process.env.EAS_PROJECT_ID ?? EAS_PROJECT_ID },
  },
});
