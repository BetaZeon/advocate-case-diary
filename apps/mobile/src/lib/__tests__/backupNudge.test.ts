import { normalizeStatus } from '@/backup/statusModel';
import { backupNudge, isSnoozed, NUDGE_DAY_MS, nudgeShortLabel, nudgeText, SNOOZE_MS, toEngineBackupStatus, visibleBackupNudge } from '../backupNudge';

const now = new Date('2026-11-30T12:00:00Z');
const ago = (days: number) => new Date(now.getTime() - days * NUDGE_DAY_MS).toISOString();
const account = { email: 'a@example.com' };
const s = (raw: unknown) => normalizeStatus(raw);

describe('backupNudge', () => {
  it('not connected: red, set up Google Drive backup', () => {
    const n = backupNudge(s({}), now, { driveConfigured: true });
    expect(n).toEqual({ level: 'danger', kind: 'not_connected' });
    expect(nudgeText(n!)).toEqual({
      title: 'Your cases are not backed up',
      message: 'If this phone is lost or damaged, your cases and documents are lost. Set up Google Drive backup — it takes a minute.',
      button: 'Set up backup now',
    });
    expect(nudgeShortLabel(n!)).toBe('Not set up');
    // a recent backup file does not count as Drive backup
    expect(backupNudge(s({ file: { lastCreatedAt: ago(0) } }), now, { driveConfigured: true })?.kind).toBe('not_connected');
  });

  it('Drive not configured in this build: still red, suggests a backup file', () => {
    const n = backupNudge(s({ drive: { account, lastSuccessAt: ago(0) } }), now, { driveConfigured: false });
    expect(n).toEqual({ level: 'danger', kind: 'not_configured' });
    expect(nudgeText(n!).message).toMatch(/Save a backup file to a safe place until Google Drive backup is available/);
    expect(nudgeText(n!).button).toBe('Set up backup now');
  });

  it('stale: amber with the number of days', () => {
    const n = backupNudge(s({ drive: { account, lastSuccessAt: ago(5) } }), now, { driveConfigured: true });
    expect(n).toEqual({ level: 'warning', kind: 'stale', days: 5 });
    expect(nudgeText(n!).title).toBe('Last backup to Google Drive was 5 days ago');
    expect(nudgeShortLabel(n!)).toBe('Backup is old');
    expect(backupNudge(s({ drive: { account, lastSuccessAt: ago(3) } }), now, { driveConfigured: true })?.level).toBe('warning');
    const never = backupNudge(s({ drive: { account } }), now, { driveConfigured: true });
    expect(never).toEqual({ level: 'warning', kind: 'stale', days: null });
    expect(nudgeText(never!).title).toBe('Nothing has been backed up to Google Drive yet');
  });

  it('stale with a newer failure includes the error', () => {
    const n = backupNudge(s({ drive: { account, lastSuccessAt: ago(4), lastError: { at: ago(1), message: 'No internet' } } }), now, { driveConfigured: true });
    expect(n).toMatchObject({ level: 'warning', days: 4, error: 'No internet' });
    expect(nudgeText(n!).message).toMatch(/No internet/);
  });

  it('fresh: nothing to show', () => {
    expect(backupNudge(s({ drive: { account, lastSuccessAt: ago(2.9) } }), now, { driveConfigured: true })).toBeNull();
    expect(backupNudge(s({ drive: { account, lastSuccessAt: ago(0) } }), now, { driveConfigured: true })).toBeNull();
  });

  it('snoozed: hidden for 24 hours, then back', () => {
    const until = now.getTime() + SNOOZE_MS;
    expect(SNOOZE_MS).toBe(NUDGE_DAY_MS);
    expect(isSnoozed(until, now)).toBe(true);
    expect(visibleBackupNudge(s({}), now, { driveConfigured: true, snoozedUntil: until })).toBeNull();
    const later = new Date(until + 1);
    expect(isSnoozed(until, later)).toBe(false);
    expect(visibleBackupNudge(s({}), later, { driveConfigured: true, snoozedUntil: until })?.kind).toBe('not_connected');
    expect(visibleBackupNudge(s({}), now, { driveConfigured: true, snoozedUntil: null })?.kind).toBe('not_connected');
    expect(isSnoozed(NaN, now)).toBe(false);
  });
});

describe('toEngineBackupStatus', () => {
  it('maps the phone status to set_backup_status args', () => {
    expect(toEngineBackupStatus(s({}), true)).toEqual({ drive_connected: false, drive_configured: true, last_backup_at: null, last_file_backup_at: null });
    expect(toEngineBackupStatus(s({ drive: { account, lastSuccessAt: ago(1) }, file: { lastCreatedAt: ago(2) } }), true)).toEqual({
      drive_connected: true,
      drive_configured: true,
      last_backup_at: ago(1),
      last_file_backup_at: ago(2),
    });
    expect(toEngineBackupStatus(s({ drive: { account } }), false).drive_connected).toBe(false);
  });
});
