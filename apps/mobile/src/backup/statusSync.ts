/**
 * Reports the phone's backup health to the engine (`set_backup_status`) so the web portal can show
 * "Your cases are not backed up to Google Drive". Runs on start, whenever the backup status changes, and after the
 * engine is reopened (restore). The engine only bumps change_version when the values really change.
 */
import { useEffect, useRef } from 'react';
import { setBackupStatus, useCmsClient } from '@cms/api';
import { toEngineBackupStatus } from '@/lib/backupNudge';
import { useBackupStatus } from './status';

export function useBackupStatusSync(): void {
  const client = useCmsClient();
  const { status, driveConfigured } = useBackupStatus();
  const input = toEngineBackupStatus(status, driveConfigured);
  const key = JSON.stringify(input);
  const last = useRef<{ client: unknown; key: string } | null>(null);
  useEffect(() => {
    if (client.kind !== 'local') return;
    if (last.current && last.current.client === client && last.current.key === key) return;
    last.current = { client, key };
    setBackupStatus(client, JSON.parse(key)).catch(() => {
      last.current = null; // try again on the next render
    });
  }, [client, key]);
}

/** Mount once (Home screen). Renders nothing. */
export function BackupStatusSync(): null {
  useBackupStatusSync();
  return null;
}
