import { backupWarning, DAY_MS, isDriveBackupDue, normalizeStatus } from '../statusModel';

const now = new Date('2026-11-29T12:00:00Z');
const ago = (days: number) => new Date(now.getTime() - days * DAY_MS).toISOString();
const account = { email: 'a@example.com' };

describe('isDriveBackupDue', () => {
  it('is due after 24 h, never without an account, and waits 2 h after a failure', () => {
    expect(isDriveBackupDue(normalizeStatus({}), now)).toBe(false);
    expect(isDriveBackupDue(normalizeStatus({ drive: { account } }), now)).toBe(true);
    expect(isDriveBackupDue(normalizeStatus({ drive: { account, lastSuccessAt: ago(0.5) } }), now)).toBe(false);
    expect(isDriveBackupDue(normalizeStatus({ drive: { account, lastSuccessAt: ago(1.01) } }), now)).toBe(true);
    expect(isDriveBackupDue(normalizeStatus({ drive: { account, lastSuccessAt: ago(2), lastError: { at: ago(0.05), message: 'x' } } }), now)).toBe(false);
    expect(isDriveBackupDue(normalizeStatus({ drive: { account, lastSuccessAt: ago(2), lastError: { at: ago(0.1), message: 'x' } } }), now)).toBe(true);
  });
});

describe('backupWarning', () => {
  const w = (raw: unknown, driveConfigured = true) => backupWarning(normalizeStatus(raw), now, { driveConfigured });

  it('asks for a first backup', () => {
    expect(w({})?.message).toMatch(/No backup yet/);
    expect(w({ drive: { account } })?.message).toMatch(/has not run yet/);
  });

  it('is quiet when backups are recent', () => {
    expect(w({ drive: { account, lastSuccessAt: ago(1) } })).toBeNull();
    expect(w({ file: { lastCreatedAt: ago(2) } })).toBeNull();
  });

  it('warns about stale Drive backups and includes the failure', () => {
    expect(w({ drive: { account, lastSuccessAt: ago(5) } })).toEqual({ level: 'warning', message: 'Last backup 5 days ago.' });
    const x = w({ drive: { account, lastSuccessAt: ago(8), lastError: { at: ago(0.1), message: 'Your Google Drive is full.' } } });
    expect(x?.level).toBe('danger');
    expect(x?.message).toMatch(/8 days ago\. Your Google Drive is full/);
  });

  it('a recent backup file silences the Drive warning', () => {
    expect(w({ drive: { account, lastSuccessAt: ago(5) }, file: { lastCreatedAt: ago(1) } })).toBeNull();
  });

  it('falls back to file backups when Drive is not configured', () => {
    expect(w({ drive: { account, lastSuccessAt: ago(1) }, file: { lastCreatedAt: ago(10) } }, false)?.message).toMatch(/10 days ago/);
  });
});
