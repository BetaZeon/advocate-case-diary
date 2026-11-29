/**
 * Google Drive backup configuration. The Web client id comes from EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID (inlined at build
 * time) or `extra.googleWebClientId` in app.config.ts. Without it the Drive section says it is not set up and the
 * manual backup file still works. See README.md → "Google Drive backup setup".
 */
import Constants from 'expo-constants';

export function googleWebClientId(): string {
  const fromEnv = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ?? '';
  const extra = (Constants.expoConfig?.extra ?? {}) as { googleWebClientId?: unknown };
  const fromExtra = typeof extra.googleWebClientId === 'string' ? extra.googleWebClientId : '';
  return (fromEnv || fromExtra).trim();
}

export function isDriveConfigured(): boolean {
  return /\.apps\.googleusercontent\.com$/.test(googleWebClientId());
}

/** Name of the folder created in the advocate's My Drive. */
export const DRIVE_FOLDER_NAME = 'Case Diary Backup';
