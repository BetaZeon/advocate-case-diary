/**
 * Backup & restore public API. See FORMAT.md for the file / Drive formats and apps/mobile/README.md for setup.
 *
 * App integration (root layout):
 *   import { BackupScheduler } from '@/backup';     // importing also defines the background task
 *   <BackupScheduler />                              // once, inside the providers
 *   <Stack.Screen name="backup" options={{ title: 'Backup' }} />
 * Dashboard / settings:
 *   const { warning } = useBackupStatus();           // { level: 'warning' | 'danger', message } | null
 */
export { useBackupStatus, type BackupStatusView, type BackupStatus, type BackupWarning } from './status';
export { BackupScheduler, useAutoBackup, maybeRunAutoBackup } from './scheduler';
export { isDriveConfigured } from './config';
