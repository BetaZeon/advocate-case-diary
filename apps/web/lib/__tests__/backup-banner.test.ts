import { describe, expect, it } from 'vitest';
import type { BackupStatusInfo } from '@cms/shared';
import { backupBannerContent } from '../backup-banner';

const now = new Date('2026-11-30T12:00:00Z');
const ago = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();
const base: BackupStatusInfo = { drive_connected: true, drive_configured: true, last_backup_at: ago(1), last_file_backup_at: null, updated_at: ago(0) };

describe('backupBannerContent', () => {
  it('red when the phone never reported or Drive is not connected', () => {
    const empty: BackupStatusInfo = { drive_connected: false, drive_configured: false, last_backup_at: null, last_file_backup_at: null, updated_at: null };
    const expected = { tone: 'danger', text: 'Your cases are not backed up to Google Drive. On the phone, open More → Backup and restore to set it up.' };
    expect(backupBannerContent(empty, now)).toEqual(expected);
    expect(backupBannerContent({ ...base, drive_connected: false }, now)).toEqual(expected);
    expect(backupBannerContent(undefined, now)?.tone).toBe('danger');
  });
  it('amber when the last Drive backup is old or missing', () => {
    expect(backupBannerContent({ ...base, last_backup_at: ago(5) }, now)).toEqual({
      tone: 'warning',
      text: 'Last backup to Google Drive was 5 days ago. On the phone, open More → Backup and restore and tap “Back up now”.',
    });
    expect(backupBannerContent({ ...base, last_backup_at: null }, now)?.text).toMatch(/^Nothing has been backed up/);
  });
  it('hidden when connected and fresh', () => {
    expect(backupBannerContent(base, now)).toBeNull();
  });
});
