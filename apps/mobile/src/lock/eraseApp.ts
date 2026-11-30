/** App glue for "Erase and start again". Lock keys are cleared only after the data is gone. */
import { Directory, Paths } from 'expo-file-system';
import { closeEngine, getDbPath, getDocumentsDir, reopenEngine } from '@/engine';
import { eraseLocalData } from '@/engine/erase';
import { isDriveConfigured } from '@/backup/config';
import { disconnectGoogle } from '@/backup/google';
import { exclusive } from '@/backup/lock';
import { backupStateDir, expoFs, toUri } from '@/backup/fsio';
import { unregisterBackgroundBackup } from '@/backup/scheduler';
import { updateStatus } from '@/backup/status';
import { DEFAULT_STATUS, normalizeStatus } from '@/backup/statusModel';
import { portal } from '@/webPortal';
import { pinVault } from './vault';

const CACHE_DIRS = ['engine-tmp', 'backup-out', 'backup-in', 'backup-work', 'documents', 'reports', 'scans'];

export async function eraseEverything(): Promise<void> {
  await exclusive('erase', async () => {
    await portal.stop().catch(() => undefined);
    // Sign out of Google so nobody can restore the Drive backup without choosing the account again.
    if (isDriveConfigured()) await disconnectGoogle().catch(() => undefined);
    await unregisterBackgroundBackup().catch(() => undefined);
    eraseLocalData({ closeEngine, reopenEngine }, expoFs, {
      liveDb: toUri(getDbPath()),
      liveDocs: getDocumentsDir(),
      extra: [backupStateDir().uri, ...CACHE_DIRS.map((n) => new Directory(Paths.cache, n).uri)],
    });
    // Reset the in-memory backup status (Drive account, last backup) as well as the file.
    await updateStatus(() => normalizeStatus(DEFAULT_STATUS));
  });
  await pinVault.clearAll();
  await pinVault.markErased();
}
