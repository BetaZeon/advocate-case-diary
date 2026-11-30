import type { BackupStatusInfo, BackupStatusInput } from '@cms/shared';
import type { CmsClient } from './client';
import { CmsError } from './errors';
import { call } from './internal';

/** The phone's last reported backup health (engine `get_backup_status`; works on both transports). */
export async function getBackupStatus(client: CmsClient): Promise<BackupStatusInfo> {
  return call(client, 'get_backup_status', {});
}

/** Phone only: report backup health to the engine so the web portal can show it. http → VALIDATION, never sent. */
export async function setBackupStatus(client: CmsClient, input: BackupStatusInput): Promise<BackupStatusInfo> {
  if (client.kind !== 'local') throw new CmsError('VALIDATION', 'Backup status can only be reported by the phone.');
  return call(client, 'set_backup_status', {
    drive_connected: input.drive_connected,
    drive_configured: input.drive_configured,
    last_backup_at: input.last_backup_at,
    last_file_backup_at: input.last_file_backup_at,
  });
}

/** Days after the last Google Drive backup when the warning turns on. */
export const BACKUP_STALE_DAYS = 3;
const DAY_MS = 86_400_000;

export type BackupAlert =
  | { level: 'danger'; reason: 'not_connected' }
  | { level: 'warning'; reason: 'stale'; days: number | null }
  | null;

/**
 * Whether the web portal should warn about backups:
 *  - danger: Google Drive backup is not connected (also when the phone never reported);
 *  - warning: connected but no successful Drive backup, or the last one is BACKUP_STALE_DAYS or more days old;
 *  - null: connected and fresh.
 */
export function backupAlert(s: BackupStatusInfo | null | undefined, now: Date = new Date()): BackupAlert {
  if (!s || !s.drive_connected) return { level: 'danger', reason: 'not_connected' };
  const t = s.last_backup_at ? Date.parse(s.last_backup_at) : NaN;
  if (!Number.isFinite(t)) return { level: 'warning', reason: 'stale', days: null };
  const days = Math.floor((now.getTime() - t) / DAY_MS);
  return days >= BACKUP_STALE_DAYS ? { level: 'warning', reason: 'stale', days } : null;
}
