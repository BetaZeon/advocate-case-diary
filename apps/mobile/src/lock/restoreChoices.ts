/**
 * First-run "bring my data back" decisions and wording. Pure (no React Native / Expo imports), unit-tested.
 * The screens are in SetupScreen.tsx / RestoreSetup.tsx.
 */
import { formatDateTime } from '@cms/shared';
import type { DriveSnapshotInfo } from '@/backup/driveBackup';
import { formatBytes } from '@/backup/format';

export const DRIVE_NOT_SET_UP_TEXT = 'Google Drive is not set up in this version of the app yet.';
export const OFFLINE_TEXT = 'Connect to the internet to restore from Google Drive.';
export const SCREEN_LOCK_FAILED_TEXT = 'Your phone’s screen lock was not confirmed. Try again.';
export const ERASED_HINT_TEXT =
  'This phone’s data was erased. To bring back your cases from Google Drive or a backup file, tap “I’ve used Case Diary before”.';

export interface RestoreOptionsView {
  google: { enabled: boolean; note: string | null };
  file: { enabled: boolean };
  /** Info shown on the first screen after "Erase and start again". */
  erasedHint: string | null;
}

/** Which restore choices the first-run screen shows. The backup file always works; Google needs a configured build. */
export function restoreOptions(o: { driveConfigured: boolean; erased: boolean }): RestoreOptionsView {
  return {
    google: o.driveConfigured ? { enabled: true, note: null } : { enabled: false, note: DRIVE_NOT_SET_UP_TEXT },
    file: { enabled: true },
    erasedHint: o.erased ? ERASED_HINT_TEXT : null,
  };
}

export type RestoreGate = 'allow' | 'ask-screen-lock';

/**
 * Restoring from Google on a phone that was erased needs the phone's own screen lock first (when it has one), so a
 * thief who erased the app cannot pull the data back with the Google account signed in on the phone. A fresh
 * install has nothing to protect, and a phone without a screen lock has nothing to ask for.
 */
export function driveRestoreGate(o: { erasedBefore: boolean; screenLockAvailable: boolean }): RestoreGate {
  return o.erasedBefore && o.screenLockAvailable ? 'ask-screen-lock' : 'allow';
}

/** NetInfo state → can we reach Google? (`isInternetReachable` is null while unknown: treat as online.) */
export function isOnline(net: { isConnected: boolean | null; isInternetReachable?: boolean | null }): boolean {
  return net.isConnected !== false && net.isInternetReachable !== false;
}

/**
 * A Google account recorded on a phone still in first-run setup, with no restore done, is left over from an
 * abandoned "bring my data back". Forget it: otherwise the daily backup would upload an empty diary and, after a
 * week, push the real backups out of Google Drive.
 */
export function shouldForgetGoogleOnSetup(s: { drive: { account?: unknown }; lastRestoreAt?: string }): boolean {
  return !!s.drive.account && !s.lastRestoreAt;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export interface SnapshotRow {
  key: string;
  title: string;
  /** "40 cases · 31 documents · 120 MB", or a plain note when the details could not be read. */
  details: string;
  /** "Made on Galaxy A15", when the backup recorded the phone's name. */
  device: string | null;
  newest: boolean;
  accessibilityLabel: string;
}

export function snapshotDetails(s: Pick<DriveSnapshotInfo, 'manifest' | 'totalBytes'>): string {
  if (!s.manifest) return 'Details not available';
  const parts = [plural(s.manifest.counts.cases, 'case'), plural(s.manifest.counts.documents, 'document')];
  if (s.totalBytes != null) parts.push(formatBytes(s.totalBytes));
  return parts.join(' · ');
}

/** Rows for the list of Google Drive backups, newest first. */
export function snapshotRows(list: DriveSnapshotInfo[], fmt: (iso: string) => string = formatDateTime): SnapshotRow[] {
  const sorted = [...list].sort((a, b) => (a.snapshotId < b.snapshotId ? 1 : a.snapshotId > b.snapshotId ? -1 : 0));
  return sorted.map((s, i) => {
    const when = fmt(s.createdAt);
    const title = i === 0 ? `${when} (newest)` : when;
    const details = snapshotDetails(s);
    const name = s.manifest?.device_name?.trim();
    const device = name ? `Made on ${name.length > 60 ? `${name.slice(0, 60)}…` : name}` : null;
    return {
      key: s.snapshotId,
      title,
      details,
      device,
      newest: i === 0,
      accessibilityLabel: [`Backup from ${title}`, details, device].filter(Boolean).join('. '),
    };
  });
}

/** One sentence for the "done" screen. */
export function restoredSummary(r: { manifest: { counts: { cases: number } }; documentsRestored: number; problems: string[] }): string {
  const base = `Your data is back: ${plural(r.manifest.counts.cases, 'case')} and ${plural(r.documentsRestored, 'document')}.`;
  if (r.problems.length === 0) return base;
  return `${base} ${plural(r.problems.length, 'document file')} could not be restored because ${r.problems.length === 1 ? 'it was' : 'they were'} missing or damaged in the backup.`;
}

/** The advocate's name from the restored profile, to prefill the name field. */
export function prefillName(profile: { full_name?: string | null } | null | undefined): string {
  return profile?.full_name?.trim() ?? '';
}

function errorName(e: unknown): string {
  return e && typeof e === 'object' && 'name' in e ? String((e as { name: unknown }).name) : '';
}
function errorMessageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e ?? '');
}

/**
 * Plain-words error for the restore screens, or null when nothing should be shown (the user cancelled sign-in).
 * Messages written for people by the backup code (format, free space, damaged database) are passed through.
 */
export function restoreErrorText(e: unknown, source: 'google' | 'file'): string | null {
  const name = errorName(e);
  const msg = errorMessageOf(e).trim();
  if (name === 'SignInCancelled') return null;
  if (name === 'BusyError') return 'Another backup task is still running. Wait a minute, then try again.';
  if (name === 'DriveError') {
    const status = Number((e as { status?: unknown }).status);
    if (status === 401 || status === 403) return 'Google did not let Case Diary open your backups. Sign in again, then try again.';
    if (status === 404) return 'This backup is no longer in your Google Drive. Choose another backup.';
  }
  if (name === 'BackupFormatError' || name === 'RestoreError' || /^Not enough free space/.test(msg)) return msg;
  if (/Google Play services|misconfigured|screen lock/i.test(msg)) return msg;
  if (source === 'google' && /network|internet|timed? ?out|unable to resolve|failed to connect|connection/i.test(msg)) {
    return 'The internet connection was lost. Connect to the internet, then try again.';
  }
  const lead = source === 'google' ? 'Could not restore from Google Drive. Check your internet connection, then try again.' : 'Could not restore from this backup file.';
  return msg ? `${lead} (Details: ${msg})` : lead;
}

/** The backup file picker returns any file; warn when the name does not look like a Case Diary backup. */
export function looksLikeBackupFile(name: string | null | undefined): boolean {
  return /\.cdbackup$/i.test(name ?? '');
}
