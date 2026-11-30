/**
 * "Your cases are not backed up" warning rules (Home card, More tab dot). Pure and unit-tested; the hook with the
 * persisted "Remind me tomorrow" lives in ./useBackupNudge.ts.
 */
import type { BackupStatusInput } from '@cms/shared';
import type { BackupStatus } from '@/backup/statusModel';

export const NUDGE_DAY_MS = 24 * 60 * 60 * 1000;
/** A Google Drive backup older than this many days shows the softer (amber) warning. */
export const STALE_AFTER_DAYS = 3;
/** "Remind me tomorrow" hides the warning for this long. */
export const SNOOZE_MS = NUDGE_DAY_MS;

export type BackupNudge =
  /** Drive backup is available in this build but no Google account is linked. */
  | { level: 'danger'; kind: 'not_connected' }
  /** This build has no Google Drive backup: only the backup file is possible. */
  | { level: 'danger'; kind: 'not_configured' }
  /** Linked, but the last successful Drive backup is old (days) or never happened (null). */
  | { level: 'warning'; kind: 'stale'; days: number | null; error?: string };

/** The warning to show, ignoring "Remind me tomorrow". null = backed up to Google Drive recently. */
export function backupNudge(s: BackupStatus, now: Date, opts: { driveConfigured: boolean }): BackupNudge | null {
  if (!opts.driveConfigured) return { level: 'danger', kind: 'not_configured' };
  if (!s.drive.account) return { level: 'danger', kind: 'not_connected' };
  const last = s.drive.lastSuccessAt ? Date.parse(s.drive.lastSuccessAt) : NaN;
  const failing = !!s.drive.lastError && (!Number.isFinite(last) || Date.parse(s.drive.lastError.at) > last);
  const error = failing ? s.drive.lastError!.message : undefined;
  if (!Number.isFinite(last)) return { level: 'warning', kind: 'stale', days: null, ...(error ? { error } : {}) };
  const days = Math.floor((now.getTime() - last) / NUDGE_DAY_MS);
  if (days < STALE_AFTER_DAYS) return null;
  return { level: 'warning', kind: 'stale', days, ...(error ? { error } : {}) };
}

/** True while a "Remind me tomorrow" is in effect. */
export function isSnoozed(snoozedUntil: number | null | undefined, now: Date): boolean {
  return typeof snoozedUntil === 'number' && Number.isFinite(snoozedUntil) && snoozedUntil > now.getTime();
}

/** The warning after applying the snooze. */
export function visibleBackupNudge(
  s: BackupStatus,
  now: Date,
  opts: { driveConfigured: boolean; snoozedUntil?: number | null },
): BackupNudge | null {
  if (isSnoozed(opts.snoozedUntil, now)) return null;
  return backupNudge(s, now, opts);
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

export interface NudgeText {
  title: string;
  message: string;
  button: string;
}

export function nudgeText(n: BackupNudge): NudgeText {
  if (n.kind === 'not_connected') {
    return {
      title: 'Your cases are not backed up',
      message: 'If this phone is lost or damaged, your cases and documents are lost. Set up Google Drive backup — it takes a minute.',
      button: 'Set up backup now',
    };
  }
  if (n.kind === 'not_configured') {
    return {
      title: 'Your cases are not backed up',
      message: 'If this phone is lost or damaged, your cases and documents are lost. Save a backup file to a safe place until Google Drive backup is available.',
      button: 'Set up backup now',
    };
  }
  const when = n.days === null ? 'Nothing has been backed up to Google Drive yet' : n.days === 0 ? 'Last backup to Google Drive was today' : `Last backup to Google Drive was ${plural(n.days, 'day')} ago`;
  return {
    title: when,
    message: n.error ? `The last try did not work: ${n.error}` : 'Open Backup and restore and tap “Back up now”.',
    button: 'Back up now',
  };
}

/** Short words for the More tab row. */
export function nudgeShortLabel(n: BackupNudge): string {
  return n.kind === 'stale' ? 'Backup is old' : 'Not set up';
}

/** What the phone reports to the engine (`set_backup_status`) for the web portal banner. */
export function toEngineBackupStatus(s: BackupStatus, driveConfigured: boolean): BackupStatusInput {
  return {
    drive_connected: driveConfigured && !!s.drive.account,
    drive_configured: driveConfigured,
    last_backup_at: s.drive.lastSuccessAt ?? null,
    last_file_backup_at: s.file.lastCreatedAt ?? null,
  };
}
