/**
 * Daily automatic Google Drive backup:
 * - on app start / every return to the foreground, if the last success is older than 24 h;
 * - best effort in the background via expo-background-task (Android WorkManager, runs with network, roughly every
 *   8 h at the OS's discretion; the task itself only backs up when one is due).
 * "Only on Wi-Fi" (default on) skips automatic runs on mobile data. Manual "Back up now" ignores it.
 *
 * IMPORTANT: this module must be imported at app start (TaskManager.defineTask must run when the JS bundle is
 * loaded, including for headless background launches): `import '@/backup/scheduler';` in the root layout, and
 * render `<BackupScheduler />` (or call `useAutoBackup()`) once inside it.
 */
import NetInfo from '@react-native-community/netinfo';
import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { isDriveConfigured } from './config';
import { runDriveBackup } from './driveBackup';
import { safetyDir } from './fileBackup';
import { removeQuietly } from './fsio';
import { currentTask } from './lock';
import { readStatus } from './status';
import { DAY_MS, isDriveBackupDue } from './statusModel';

export const BACKUP_TASK = 'case-diary-drive-backup';
const BACKGROUND_INTERVAL_MIN = 8 * 60;

export type AutoBackupOutcome = 'ran' | 'not-configured' | 'not-due' | 'busy' | 'offline' | 'not-on-wifi';

export async function maybeRunAutoBackup(): Promise<AutoBackupOutcome> {
  if (!isDriveConfigured()) return 'not-configured';
  const s = readStatus();
  if (!isDriveBackupDue(s, new Date())) return 'not-due';
  if (currentTask()) return 'busy';
  const net = await NetInfo.fetch();
  if (!net.isConnected || net.isInternetReachable === false) return 'offline';
  if (s.settings.wifiOnly && net.type !== 'wifi' && net.type !== 'ethernet') return 'not-on-wifi';
  await runDriveBackup();
  return 'ran';
}

if (!TaskManager.isTaskDefined(BACKUP_TASK)) {
  TaskManager.defineTask(BACKUP_TASK, async () => {
    try {
      await maybeRunAutoBackup();
      return BackgroundTask.BackgroundTaskResult.Success;
    } catch {
      return BackgroundTask.BackgroundTaskResult.Failed;
    }
  });
}

export async function registerBackgroundBackup(): Promise<void> {
  if (!isDriveConfigured() || !readStatus().drive.account) return;
  if ((await BackgroundTask.getStatusAsync()) !== BackgroundTask.BackgroundTaskStatus.Available) return;
  if (!(await TaskManager.isTaskRegisteredAsync(BACKUP_TASK))) {
    await BackgroundTask.registerTaskAsync(BACKUP_TASK, { minimumInterval: BACKGROUND_INTERVAL_MIN });
  }
}

export async function unregisterBackgroundBackup(): Promise<void> {
  if (await TaskManager.isTaskRegisteredAsync(BACKUP_TASK)) await BackgroundTask.unregisterTaskAsync(BACKUP_TASK);
}

/** The pre-restore safety copy is kept for 7 days after a restore, then deleted. */
function purgeOldSafetyCopy() {
  const at = readStatus().lastRestoreAt;
  if (at && Date.now() - Date.parse(at) > 7 * DAY_MS) removeQuietly(safetyDir());
}

/** Runs the due-check on mount and whenever the app returns to the foreground. */
export function useAutoBackup(): void {
  useEffect(() => {
    const check = () => {
      purgeOldSafetyCopy();
      void registerBackgroundBackup().catch(() => undefined);
      void maybeRunAutoBackup().catch(() => undefined); // errors are recorded in the status
    };
    const t = setTimeout(check, 5000); // let the app settle after launch
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') check();
    });
    return () => {
      clearTimeout(t);
      sub.remove();
    };
  }, []);
}

/** Drop-in component for the root layout. */
export function BackupScheduler(): null {
  useAutoBackup();
  return null;
}
