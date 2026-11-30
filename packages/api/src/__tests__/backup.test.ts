import { describe, expect, it, vi } from 'vitest';
import type { BackupStatusInfo } from '@cms/shared';
import { backupAlert, getBackupStatus, setBackupStatus } from '../backup';
import { createHttpClient } from '../http';
import { createLocalClient, type LocalEngine } from '../local';
import { queryKeys } from '../queryKeys';
import { createMockClient } from './mockClient';

const INPUT = { drive_connected: true, drive_configured: true, last_backup_at: '2026-11-28T10:00:00.000Z', last_file_backup_at: null };
const INFO: BackupStatusInfo = { ...INPUT, updated_at: '2026-11-29T06:00:00.000Z' };
const now = new Date('2026-11-30T12:00:00Z');

describe('backup status functions', () => {
  it('local transport: get and set call the engine', async () => {
    const call = vi.fn(async (m: string) => (m === 'get_backup_status' ? INFO : INFO));
    const client = createLocalClient({ call, onChange: () => () => {} } as unknown as LocalEngine);
    await expect(getBackupStatus(client)).resolves.toEqual(INFO);
    await expect(setBackupStatus(client, INPUT)).resolves.toEqual(INFO);
    expect(call.mock.calls).toEqual([
      ['get_backup_status', {}],
      ['set_backup_status', INPUT],
    ]);
  });

  it('http transport: get POSTs /api/call/get_backup_status; set never leaves the browser', async () => {
    const fetchFn = vi.fn(async () => new Response(JSON.stringify({ data: INFO }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    const client = createHttpClient({
      baseUrl: 'http://192.168.43.1:8080',
      storage: { getItem: () => 'tok', setItem: () => {}, removeItem: () => {} },
      fetch: fetchFn as unknown as typeof fetch,
      XMLHttpRequest: null,
    });
    await expect(getBackupStatus(client)).resolves.toEqual(INFO);
    expect(String((fetchFn.mock.calls[0] as unknown[])[0])).toBe('http://192.168.43.1:8080/api/call/get_backup_status');
    await expect(setBackupStatus(client, INPUT)).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(client.call('set_backup_status', INPUT)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('mock client records args (null timestamps kept)', async () => {
    const { client, calls } = createMockClient();
    await setBackupStatus(client, { ...INPUT, drive_connected: false, last_backup_at: null });
    expect(calls.call[0]).toEqual({ method: 'set_backup_status', args: { ...INPUT, drive_connected: false, last_backup_at: null } });
  });

  it('has its own query key', () => {
    expect(queryKeys.backupStatus()).toEqual(['cms', 'backupStatus']);
  });
});

describe('backupAlert', () => {
  const ago = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
  it('danger when not connected or never reported', () => {
    expect(backupAlert(null, now)).toEqual({ level: 'danger', reason: 'not_connected' });
    expect(backupAlert({ ...INFO, drive_connected: false }, now)).toEqual({ level: 'danger', reason: 'not_connected' });
    expect(backupAlert({ ...INFO, drive_connected: false, drive_configured: false, updated_at: null }, now)?.level).toBe('danger');
  });
  it('warning when connected but stale or never backed up', () => {
    expect(backupAlert({ ...INFO, last_backup_at: ago(5) }, now)).toEqual({ level: 'warning', reason: 'stale', days: 5 });
    expect(backupAlert({ ...INFO, last_backup_at: ago(3) }, now)).toEqual({ level: 'warning', reason: 'stale', days: 3 });
    expect(backupAlert({ ...INFO, last_backup_at: null }, now)).toEqual({ level: 'warning', reason: 'stale', days: null });
  });
  it('null when connected and fresh', () => {
    expect(backupAlert({ ...INFO, last_backup_at: ago(2.9) }, now)).toBeNull();
    expect(backupAlert({ ...INFO, last_backup_at: ago(0) }, now)).toBeNull();
  });
});
