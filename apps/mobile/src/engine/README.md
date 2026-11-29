# `src/engine` — the on-phone backend

The phone is the backend: `@cms/engine` runs in-process on top of expo-sqlite and expo-file-system.

| File | What |
|---|---|
| `sqliteDriver.ts` | `createSqliteDriver(db)` — `SqlDriver` over expo-sqlite's sync API (`BEGIN IMMEDIATE`, nested calls use SAVEPOINTs) |
| `fileStore.ts` | `createFileStore(rootUri)` — `FileStore` rooted at `<documentDirectory>/documents/` |
| `platform.ts` | `phonePlatform` — `Platform` (temp files in `<cacheDirectory>/engine-tmp/`, `htmlToPdf` via expo-print, A4 landscape) |
| `random.ts` | `randomBytes(n)` — expo-crypto `getRandomBytes` |
| `index.ts` | the singleton + lifecycle API below |
| `useEngineReady.ts` | hook used by the root layout to gate rendering until the DB is open and migrated |

## API for other modules (backup, web portal)

```ts
import { getEngine, closeEngine, reopenEngine, getDbPath, getDocumentsDir, getDbDir, DB_NAME } from '@/engine';

DB_NAME: 'cms.db'
getEngine(): Engine                 // opens cms.db (WAL, foreign_keys=ON), migrates, createEngine; same instance until closed
closeEngine(): void                 // engine.close() → closes the SQLite connection; the next getEngine() reopens
reopenEngine(): Engine              // closeEngine() + getEngine(); notifies subscribers so the UI swaps to the new instance
                                    // (call after a restore replaced the DB file / documents folder)
getDbPath(): string                 // absolute *path* (no file://) of cms.db
getDbDir(): string                  // absolute path of the folder holding cms.db (+ cms.db-wal / cms.db-shm)
getDocumentsDir(): string           // absolute *uri* (file://…/documents/) of the FileStore root; keys are `${case_id}/${uuid}-${name}`
subscribeEngine(cb: (e: Engine) => void): () => void   // fired after reopenEngine()
```

### Backup / restore recipe
- **Backup:** `getEngine().snapshotDatabase(path)` (VACUUM INTO — consistent, no WAL needed) + copy
  `getDocumentsDir()` (or `engine.files.listKeys()` + `engine.files.absolutePath(key)`).
- **Restore:** `closeEngine()` → delete `getDbPath()` plus `-wal`/`-shm` siblings → write the restored DB to
  `getDbPath()` → replace the documents folder → `reopenEngine()` (it re-runs `migrate`, so older backups upgrade).
  React Query caches are cleared by the root provider when the engine instance changes.

### Notes
- The local HTTP server keeps serving while the app is PIN-locked: the laptop user is the advocate, and the browser
  side has its own pairing + 30-minute idle token expiry. The Web portal screen shows the lock state.
