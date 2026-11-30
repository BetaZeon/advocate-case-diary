/**
 * Backup health reported by the phone (`set_backup_status`, phone-only) and read by the web portal
 * (`get_backup_status`, HTTP-allowed) so the portal can warn "Your cases are not backed up to Google Drive".
 * Stored as JSON in meta['backup_status'].
 */
import type { BackupStatusInfo, EngineArgs } from '@cms/shared';
import type { Ctx } from './context';
import { fail } from './util';

const KEY = 'backup_status';

export const EMPTY_BACKUP_STATUS: BackupStatusInfo = {
  drive_connected: false,
  drive_configured: false,
  last_backup_at: null,
  last_file_backup_at: null,
  updated_at: null,
};

function isoOrNull(v: unknown, field: string): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v !== 'string' || v.length > 64 || !Number.isFinite(Date.parse(v))) fail('VALIDATION', `${field} must be a date-time or null`);
  return new Date(Date.parse(v)).toISOString();
}

function bool(v: unknown, field: string): boolean {
  if (typeof v !== 'boolean') fail('VALIDATION', `${field} must be true or false`);
  return v;
}

export function getBackupStatus(ctx: Ctx): BackupStatusInfo {
  const row = ctx.db.get<{ value: string }>(`SELECT value FROM meta WHERE key = ?`, [KEY]);
  if (!row) return { ...EMPTY_BACKUP_STATUS };
  try {
    const p = JSON.parse(row.value) as Partial<BackupStatusInfo>;
    return {
      drive_connected: p.drive_connected === true,
      drive_configured: p.drive_configured === true,
      last_backup_at: typeof p.last_backup_at === 'string' ? p.last_backup_at : null,
      last_file_backup_at: typeof p.last_file_backup_at === 'string' ? p.last_file_backup_at : null,
      updated_at: typeof p.updated_at === 'string' ? p.updated_at : null,
    };
  } catch {
    return { ...EMPTY_BACKUP_STATUS };
  }
}

const same = (a: BackupStatusInfo, b: BackupStatusInfo) =>
  a.drive_connected === b.drive_connected &&
  a.drive_configured === b.drive_configured &&
  a.last_backup_at === b.last_backup_at &&
  a.last_file_backup_at === b.last_file_backup_at;

/**
 * Saves the phone's backup status. When nothing changed only updated_at is refreshed (no change_version bump, so
 * re-reporting on every app start does not trigger live updates); a real change goes through ctx.write and bumps it.
 */
export function setBackupStatus(ctx: Ctx, args: EngineArgs<'set_backup_status'>): BackupStatusInfo {
  const a = (args ?? {}) as Partial<EngineArgs<'set_backup_status'>>;
  const next: BackupStatusInfo = {
    drive_connected: bool(a.drive_connected, 'drive_connected'),
    drive_configured: bool(a.drive_configured, 'drive_configured'),
    last_backup_at: isoOrNull(a.last_backup_at, 'last_backup_at'),
    last_file_backup_at: isoOrNull(a.last_file_backup_at, 'last_file_backup_at'),
    updated_at: ctx.nowIso(),
  };
  const prev = getBackupStatus(ctx);
  const save = () => ctx.db.run(`INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, [KEY, JSON.stringify(next)]);
  if (prev.updated_at !== null && same(prev, next)) save();
  else ctx.write(save);
  return next;
}
