/**
 * Everything the backup needs from the rest of the app, behind one interface (tests inject fakes).
 * Bound to the on-phone engine singleton in src/engine (see src/engine/README.md).
 */
import Constants from 'expo-constants';
import type { Engine } from '@cms/engine';
import { closeEngine, getDbPath, getDocumentsDir, getEngine, reopenEngine } from '@/engine';

export interface BackupDeps {
  /** The live engine (opens the DB on first use). */
  getEngine(): Engine;
  /** Synchronously close the DB connection. */
  closeEngine(): void;
  /** Synchronously reopen (re-runs migrate) and notify the UI. */
  reopenEngine(): Engine;
  /** Absolute path (no file://) of the SQLite file; `-wal` / `-shm` siblings may exist. */
  getDbPath(): string;
  /** file:// URI of the FileStore root (documents/). */
  getDocumentsDir(): string;
  appVersion: string;
  /** Phone name recorded in the manifest (shown when choosing a backup to restore). */
  deviceName?: string;
}

export const appDeps: BackupDeps = {
  getEngine,
  closeEngine,
  reopenEngine,
  getDbPath,
  getDocumentsDir,
  appVersion: Constants.expoConfig?.version ?? '0.0.0',
  deviceName: Constants.deviceName ?? undefined,
};
