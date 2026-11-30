import type { DriveSnapshotInfo } from '@/backup/driveBackup';
import { buildManifest, parseManifest, type BackupManifest } from '@/backup/format';
import { PinVault, type KeyValueStore } from '../pin';
import {
  DRIVE_NOT_SET_UP_TEXT,
  driveRestoreGate,
  ERASED_HINT_TEXT,
  isOnline,
  looksLikeBackupFile,
  prefillName,
  restoredSummary,
  restoreErrorText,
  restoreOptions,
  shouldForgetGoogleOnSetup,
  snapshotDetails,
  snapshotRows,
} from '../restoreChoices';

const SHA = 'a'.repeat(64);

function manifest(o: { cases: number; documents: number; deviceName?: string; createdAt?: string }): BackupManifest {
  return buildManifest({
    createdAt: new Date(o.createdAt ?? '2026-11-29T05:04:03.000Z'),
    appVersion: '1.0.0',
    schemaVersion: 1,
    dbFile: 'cms.db',
    dbSize: 1000,
    dbSha256: SHA,
    documents: [{ key: 'c1/u1-a.pdf', size: 24 }],
    counts: { cases: o.cases, documents: o.documents },
    deviceName: o.deviceName,
  });
}

function snap(id: string, m: BackupManifest | null): DriveSnapshotInfo {
  return { snapshotId: id, createdAt: m?.created_at ?? id, manifest: m, manifestFileId: `m-${id}`, dbFileId: `d-${id}`, totalBytes: m ? 1024 * 1024 * 5 : null };
}

describe('restoreOptions', () => {
  it('offers Google and the backup file when Drive is configured', () => {
    const o = restoreOptions({ driveConfigured: true, erased: false });
    expect(o.google).toEqual({ enabled: true, note: null });
    expect(o.file.enabled).toBe(true);
    expect(o.erasedHint).toBeNull();
  });

  it('shows Google disabled with a plain note when Drive is not configured; the file still works', () => {
    const o = restoreOptions({ driveConfigured: false, erased: false });
    expect(o.google).toEqual({ enabled: false, note: DRIVE_NOT_SET_UP_TEXT });
    expect(DRIVE_NOT_SET_UP_TEXT).toBe('Google Drive is not set up in this version of the app yet.');
    expect(o.file.enabled).toBe(true);
  });

  it('points an erased phone at the new restore choice, not at More → Backup', () => {
    const o = restoreOptions({ driveConfigured: true, erased: true });
    expect(o.erasedHint).toBe(ERASED_HINT_TEXT);
    expect(o.erasedHint).toMatch(/I’ve used Case Diary before/);
    expect(o.erasedHint).not.toMatch(/More/);
  });
});

describe('driveRestoreGate (erased-phone screen-lock check)', () => {
  it('asks for the screen lock only on an erased phone that has one', () => {
    expect(driveRestoreGate({ erasedBefore: true, screenLockAvailable: true })).toBe('ask-screen-lock');
    expect(driveRestoreGate({ erasedBefore: true, screenLockAvailable: false })).toBe('allow');
    expect(driveRestoreGate({ erasedBefore: false, screenLockAvailable: true })).toBe('allow');
    expect(driveRestoreGate({ erasedBefore: false, screenLockAvailable: false })).toBe('allow');
  });

  it('the vault keeps the check after setup (fresh start) until it is confirmed', async () => {
    const data = new Map<string, string>();
    const store: KeyValueStore = { get: async (k) => data.get(k) ?? null, set: async (k, v) => void data.set(k, v), remove: async (k) => void data.delete(k) };
    const vault = new PinVault({ store, sha256Hex: async (s) => s, randomHex: () => '00', randomBytes: (n) => new Uint8Array(n), now: () => 0 });
    expect(await vault.needsRestoreCheck()).toBe(false);
    await vault.clearAll();
    await vault.markErased();
    expect(await vault.needsRestoreCheck()).toBe(true);
    await vault.clearErased(); // setup completed ("start fresh")
    expect(await vault.wasErased()).toBe(false);
    expect(await vault.needsRestoreCheck()).toBe(true); // a later restore from More → Backup is still checked
    await vault.clearRestoreCheck();
    expect(await vault.needsRestoreCheck()).toBe(false);
  });
});

describe('isOnline', () => {
  it('treats unknown reachability as online and a known disconnect as offline', () => {
    expect(isOnline({ isConnected: true, isInternetReachable: null })).toBe(true);
    expect(isOnline({ isConnected: true, isInternetReachable: true })).toBe(true);
    expect(isOnline({ isConnected: true, isInternetReachable: false })).toBe(false);
    expect(isOnline({ isConnected: false, isInternetReachable: null })).toBe(false);
  });
});

describe('shouldForgetGoogleOnSetup', () => {
  it('forgets a Google sign-in left over from an abandoned restore', () => {
    expect(shouldForgetGoogleOnSetup({ drive: { account: { email: 'a@b.c' } } })).toBe(true);
    expect(shouldForgetGoogleOnSetup({ drive: { account: { email: 'a@b.c' } }, lastRestoreAt: '2026-11-30T00:00:00Z' })).toBe(false);
    expect(shouldForgetGoogleOnSetup({ drive: {} })).toBe(false);
  });
});

describe('snapshot list formatting', () => {
  const fmt = (iso: string) => `when:${iso.slice(0, 10)}`;

  it('sorts newest first, marks the newest and shows counts, size and phone name', () => {
    const rows = snapshotRows(
      [
        snap('20261101-050000', manifest({ cases: 1, documents: 1, createdAt: '2026-11-01T05:00:00Z' })),
        snap('20261129-050403', manifest({ cases: 40, documents: 31, deviceName: '  Galaxy A15 ' })),
        snap('20261115-050000', null),
      ],
      fmt,
    );
    expect(rows.map((r) => r.key)).toEqual(['20261129-050403', '20261115-050000', '20261101-050000']);
    expect(rows[0]).toMatchObject({ title: 'when:2026-11-29 (newest)', details: '40 cases · 31 documents · 5.0 MB', device: 'Made on Galaxy A15', newest: true });
    expect(rows[1]).toMatchObject({ details: 'Details not available', device: null, newest: false });
    expect(rows[2]).toMatchObject({ title: 'when:2026-11-01', details: '1 case · 1 document · 5.0 MB' });
    expect(rows[0]!.accessibilityLabel).toBe('Backup from when:2026-11-29 (newest). 40 cases · 31 documents · 5.0 MB. Made on Galaxy A15');
  });

  it('handles an empty list and a missing size', () => {
    expect(snapshotRows([], fmt)).toEqual([]);
    expect(snapshotDetails({ manifest: manifest({ cases: 2, documents: 0 }), totalBytes: null })).toBe('2 cases · 0 documents');
  });

  it('the phone name round-trips through the manifest and is optional', () => {
    expect(parseManifest(JSON.stringify(manifest({ cases: 1, documents: 1, deviceName: 'Redmi 12' }))).device_name).toBe('Redmi 12');
    const plain = manifest({ cases: 1, documents: 1 });
    expect('device_name' in plain).toBe(false);
    expect(parseManifest(JSON.stringify(plain)).device_name).toBeUndefined();
  });
});

describe('after the restore', () => {
  it('summarises in plain words, with problems', () => {
    const m = manifest({ cases: 40, documents: 31 });
    expect(restoredSummary({ manifest: m, documentsRestored: 31, problems: [] })).toBe('Your data is back: 40 cases and 31 documents.');
    expect(restoredSummary({ manifest: m, documentsRestored: 30, problems: ['x'] })).toMatch(/1 document file could not be restored because it was missing/);
  });

  it('prefills the name from the restored profile', () => {
    expect(prefillName({ full_name: '  Adv. Sharma ' })).toBe('Adv. Sharma');
    expect(prefillName({ full_name: null })).toBe('');
    expect(prefillName(null)).toBe('');
  });
});

describe('restoreErrorText', () => {
  const named = (name: string, message: string, extra: Record<string, unknown> = {}) => Object.assign(new Error(message), { name }, extra);

  it('stays quiet when sign-in was cancelled', () => {
    expect(restoreErrorText(named('SignInCancelled', 'Sign-in was cancelled.'), 'google')).toBeNull();
  });

  it('explains Drive errors in plain words', () => {
    expect(restoreErrorText(named('DriveError', 'HTTP 401', { status: 401 }), 'google')).toMatch(/Sign in again/);
    expect(restoreErrorText(named('DriveError', 'HTTP 404', { status: 404 }), 'google')).toMatch(/no longer in your Google Drive/);
    expect(restoreErrorText(new Error('Network request failed'), 'google')).toMatch(/internet connection was lost/);
    expect(restoreErrorText(named('BusyError', 'busy'), 'file')).toMatch(/still running/);
  });

  it('passes through messages already written for people', () => {
    expect(restoreErrorText(named('BackupFormatError', 'This is not a Case Diary backup file.'), 'file')).toBe('This is not a Case Diary backup file.');
    const space = 'Not enough free space on this phone to restore this backup: about 2 GB is needed, 1 GB is free.';
    expect(restoreErrorText(new Error(space), 'google')).toBe(space);
  });

  it('falls back to a general sentence with the details', () => {
    expect(restoreErrorText(new Error('boom'), 'file')).toBe('Could not restore from this backup file. (Details: boom)');
    expect(restoreErrorText(new Error('boom'), 'google')).toMatch(/^Could not restore from Google Drive\./);
  });
});

describe('looksLikeBackupFile', () => {
  it('accepts .cdbackup in any case', () => {
    expect(looksLikeBackupFile('CaseDiary-2026-11-29-1034.cdbackup')).toBe(true);
    expect(looksLikeBackupFile('X.CDBACKUP')).toBe(true);
    expect(looksLikeBackupFile('photo.jpg')).toBe(false);
    expect(looksLikeBackupFile(null)).toBe(false);
  });
});
