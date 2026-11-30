# Phone-server edition — design and contracts

Branch `phone-server`. The Supabase build stays on `main`, untouched.

## Goal
The advocate's Android phone is the whole backend. No cloud server and no deployment.
- All data lives on the phone: SQLite and document files in app storage.
- The phone app works fully offline.
- On demand, the phone runs a small web server. A laptop on the same network opens the web portal from it, usually
  on the phone's own hotspot, e.g. `http://192.168.43.1:8080`. The laptop pairs with a 6-digit code shown on the
  phone.
- Backups go to the advocate's Google Drive (daily, and on demand) or to a backup file the advocate shares anywhere.

## Packages
| Path | What | Owner (build wave) |
|---|---|---|
| `packages/shared` | enums, rules, zod schemas, **`src/engine.ts` contract** (methods, HTTP protocol, defaults) | lead |
| `packages/engine` | `@cms/engine`: SQLite schema + every EngineContract method, daily jobs, demo seed, reports (data, XLSX, HTML), HTTP router, pairing/auth | engine-core + engine-http |
| `packages/api` | `@cms/api`: same function names and hooks as before, now over a **transport** (`createLocalClient(engine)` on the phone, `createHttpClient()` in the browser) | api |
| `apps/devserver` | Node server that runs the engine on `node:sqlite` and serves the web export and `/api`: the phone simulator for dev and e2e | engine-http |
| `apps/mobile/modules/local-server` | Expo native module (Kotlin): HTTP server, foreground service, network addresses; serves the bundled web portal and forwards `/api/*` to JS | native |
| `apps/mobile` | the phone app; engine on expo-sqlite, PIN lock, "Web portal" screen, backup | mobile + backup |
| `apps/web` | the web portal as a **static export** (`output: 'export'`), bundled into the APK | web |

`supabase/` and `packages/db-types` remain only as a reference for porting (read the SQL). They are removed at the end.

## Engine (`@cms/engine`)
```ts
// Synchronous SQL driver: both node:sqlite (DatabaseSync) and expo-sqlite (openDatabaseSync) fit.
export interface SqlDriver {
  exec(sql: string): void;                                       // DDL / multi-statement
  run(sql: string, params?: SqlParam[]): { changes: number };
  get<T>(sql: string, params?: SqlParam[]): T | undefined;
  all<T>(sql: string, params?: SqlParam[]): T[];
  transaction<T>(fn: () => T): T;                                // BEGIN IMMEDIATE … COMMIT / ROLLBACK on throw
}
export type SqlParam = string | number | null;

// Document file storage; keys are `${case_id}/${uuid}-${safe_file_name}`.
export interface FileStore {
  importFile(srcPath: string, key: string, opts?: { move?: boolean }): Promise<{ size: number }>;
  writeBytes(key: string, bytes: Uint8Array): Promise<void>;
  readBytes(key: string): Promise<Uint8Array>;
  exists(key: string): Promise<boolean>;
  size(key: string): Promise<number>;
  delete(key: string): Promise<void>;
  absolutePath(key: string): string;                             // for streaming responses / sharing
  listKeys(): Promise<string[]>;                                 // for backup and orphan sweep
}

export interface Platform {
  /** Render report HTML to a PDF file and return its absolute path. Phone: expo-print; devserver: Playwright. */
  htmlToPdf?(html: string, fileName: string): Promise<string>;
  /** Temp dir for generated files. */
  tempDir: string;
  writeTempFile(name: string, bytes: Uint8Array): Promise<string>;
}

export interface Engine extends EngineMethods /* one async method per EngineContract key, e.g. engine.get_case({id}) */ {
  call<M extends EngineMethodName>(method: M, args: EngineArgs<M>): Promise<EngineResult<M>>;
  // file-backed document ops (never via /api/call)
  addDocumentFromFile(a: { case_id; category_id; file_name; mime_type?; source_path; move?: boolean }): Promise<UploadResult>;
  addDocumentFromBytes(a: { case_id; category_id; file_name; mime_type?; bytes: Uint8Array }): Promise<UploadResult>;
  getDocumentFile(document_id: string): Promise<{ path: string; file_name: string; mime_type: string; size_bytes: number }>;
  // reports
  exportReport(req: ReportRequest, platform: Platform): Promise<{ path: string; file_name: string; mime_type: string }>;
  // jobs and maintenance
  runDailyJobs(opts?: { now?: Date }): Promise<DailyJobsResult>; // idempotent per IST day
  onChange(listener: (version: number) => void): () => void;      // fires after every committed write
  snapshotDatabase(destPath: string): void;                       // VACUUM INTO (backup)
  close(): void;
}
export function createEngine(opts: { db: SqlDriver; files: FileStore; now?: () => Date; uuid?: () => string }): Engine;
export function migrate(db: SqlDriver): void;                     // idempotent; PRAGMA user_version
export function seedDemo(engine: Engine): Promise<void>;          // 6 companies, 40 cases in every state, ~30 small docs
```

Rules ported 1:1 from `supabase/migrations/*.sql`. The pgTAP tests in `supabase/tests` define the expected behaviour.
- Same state machine, guards and error codes/messages. `EngineError` has `code`, `message` and `detail`. Messages are
  the text after `CODE: ` in the SQL `raise`.
- `CMS-YYYY-NNNNN` per-year counter. IST calendar dates (`Asia/Kolkata`, fixed +05:30) for ageing and filters.
- Queue membership and `days_pending`/`is_overdue` exactly as the views, including ageing that restarts after transfer.
- `case_activity` on every change, and notifications as the triggers write them. A `jawabdawa_draft` upload auto-sets
  `prepared`. Duplicate soft block on create and update.
- Soft-deleted documents are purged after 30 days by `runDailyJobs`, which deletes their files and sweeps orphan
  files older than 24 h. Overdue notifications are deduped per case, queue and day.
- Every write runs in `db.transaction` and bumps `change_version` (stored in a meta table).

## Phone HTTP server
Protocol: `PHONE_HTTP` in `packages/shared/src/engine.ts`. The router lives in `@cms/engine/http`:
```ts
export interface HttpRequest { method: string; path: string; query: Record<string,string>; headers: Record<string,string>; // lower-case keys
  remoteAddress: string; bodyText?: string; bodyFilePath?: string }   // bodyFilePath: raw upload body already on disk
export interface HttpResponse { status: number; headers: Record<string,string>;
  bodyText?: string; bodyFilePath?: string; deleteFileAfter?: boolean }
export function createHttpHandler(opts: { engine: Engine; platform: Platform; pairing: PairingStore;
  devCorsOrigin?: string; appVersion: string;
  // "Remember this laptop": checks the phone's app PIN (phone: pinVault.verify; devserver: CMS_DEV_PIN, default 2580)
  verifyPin?: (pin: string) => Promise<{ ok: true } | { ok: false; reason: 'wrong' | 'locked' | 'not_set'; lockedUntil?: number | null }>;
}): { handle(req: HttpRequest): Promise<HttpResponse> };
export interface PairingStore {   // tokens are stored as sha256 hashes in SQLite (table paired_devices)
  currentCode(): string; rotateCode(): string;
  listDevices(): PairedDevice[]; revokeDevice(id: string): void; revokeAll(): void;
}
export function createPairingStore(db: SqlDriver, opts?: { fixedCode?: string; now?: () => Date }): PairingStore;
```
Security rules:
- **Host check.** Only accept requests whose `Host` is an IPv4 literal, `localhost` or `*.local`, with an optional
  port. Anything else gets 421, which blocks DNS rebinding.
- **Auth.** Bearer token in a header, never a cookie, so there is no CSRF. Tokens are 32 random bytes in base64url
  and expire after 30 idle minutes.
- **Remember this laptop (trusted tokens).** The pair page has a "Remember this laptop for 30 days (only on your own
  laptop)" checkbox, ticked by default. `POST /api/pair { remember: true }` then issues a trusted token
  (`paired_devices.trusted_until` = pairing time + `PHONE_SERVER_DEFAULTS.trustedDays`, not extended by use), which
  the browser keeps in `localStorage` instead of `sessionStorage`.
  - It is granted only when the handler has `verifyPin`. Without it `remember` is ignored, `/api/unlock` is 404, and
    any trusted row in the database expires like an ordinary token.
  - After 30 idle minutes, or `POST /api/lock` from the portal's own idle timer, a trusted token is **locked**, not
    expired (`locked_at`). Every call then gets 401 `{ code: 'AUTH', detail: 'LOCKED' }`, except
    `POST /api/unlock { pin }` and `POST /api/logout`. Logout only ever removes access.
  - `/api/unlock` checks the **app PIN** with `verifyPin`. On the phone this is `pinVault.verify`, which shares the
    app's PIN failure counter and escalating lockout. A correct PIN clears the lock and restarts the idle clock.
  - A wrong PIN returns 401 AUTH "Wrong PIN" (still `LOCKED`). A vault lockout returns 429 TOO_MANY_ATTEMPTS with
    `Retry-After`. No PIN set on the phone returns 400 (`detail: 'NO_PIN'`).
  - After `PHONE_SERVER_DEFAULTS.unlockMaxFailures` (5) wrong PINs in a row on one token, that token is revoked and
    the laptop must pair again. PIN checks are serialised across all requests, so parallel guesses cannot race the
    counters.
  - After 30 days the token is invalid whatever the PIN. The phone's Web portal screen shows "Remembered until …"
    for each remembered laptop, and Disconnect revokes it at once. Disconnect in the portal clears the token from
    both storages and revokes it on the phone.
  - Ordinary (unticked) tokens behave exactly as before.
  - Trade-off: a remembered token in `localStorage` survives browser restarts, so anyone holding that browser
    profile has the token. It is still useless after 30 idle minutes without the app PIN, and a lost laptop can be
    cut off from the phone. The checkbox text tells advocates to use it only on their own laptop.
- **Pairing.** After 5 wrong codes, pairing locks for 5 minutes and the code rotates.
- **Methods.** Only `HTTP_ALLOWED_METHODS` are served; everything else is 404. Bodies are capped at 1 MB for JSON and
  25 MB for uploads (413).
- **Files.** File tickets are random, valid 5 minutes, and bound to one document.
- **Response headers.** Every response sets `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`,
  `X-Frame-Options: DENY` and `Cache-Control: no-store` for `/api`.

Static files (the web portal) are served outside the router:
- **Phone:** by Kotlin from the APK assets folder `web/`.
- **Dev:** by `apps/devserver` from `apps/web/out`.

Both serve `index.html` for a directory and apply headers from `web/_headers.json` (`{ "/path/": { "Content-Security-Policy": "..." } }`),
which the bundling script generates. The CSP uses sha256 hashes of the export's inline scripts, so no
`'unsafe-inline'` is needed for scripts.

## Native module `local-server` (apps/mobile/modules/local-server)
```ts
start(opts: { port?: number }): Promise<{ port: number; addresses: { iface: string; ip: string }[] }>; // + foreground service
stop(): Promise<void>; isRunning(): boolean; getAddresses(): Promise<{ iface: string; ip: string }[]>;
addRequestListener(cb: (r: NativeRequest) => void): Subscription;   // only /api/* is forwarded
respond(id: string, res: { status: number; headers: Record<string,string>; bodyText?: string; bodyFilePath?: string; deleteFileAfter?: boolean }): void;
// NativeRequest = HttpRequest + { id: string }. Upload bodies (POST /api/upload) are streamed to a cache file by Kotlin
// (max 25 MB + 1, else 413 without reaching JS) and passed as bodyFilePath; other bodies as bodyText (max 1 MB).
// Kotlin waits up to 60 s for respond(); else 504.
```
Built on NanoHTTPD (`org.nanohttpd:nanohttpd:2.3.1`). The foreground service shows "Web portal running · http://…"
with a Stop action, and holds a Wi-Fi lock. It works on the phone's hotspot interface (`ap0`, `swlan0`, `wlan1`, …)
and on regular Wi-Fi.

## Web portal (apps/web)
A static export with the same screens. Supabase, middleware and the nonce CSP are removed.
- Dynamic routes become query params: `/cases/view?id=`, `/cases/edit?id=`, `/companies/view?id=`. `/queues/[queue]`
  keeps `generateStaticParams`.
- `/pair` replaces login, forgot-password and reset-password. The token is kept in `sessionStorage`, or in
  `localStorage` when "Remember this laptop" is ticked. It is read from `localStorage` first.
- A 401 from any call goes back to `/pair`, except a 401 with `detail: 'LOCKED'`. That one shows a full-page
  "Welcome back — enter your app PIN to continue" screen over the page; the page stays mounted, so typed text is
  kept. The screen also has a "Use a pairing code instead" link. The 30-minute idle timer locks a remembered laptop
  in the same way instead of disconnecting it.
- Live refresh: long-poll `/api/changes` and invalidate every query on a version change.
- API base is the same origin, or `NEXT_PUBLIC_API_BASE` in dev (the devserver allows that origin with CORS in dev
  only).

## Dev and test
- `pnpm dev`: devserver on :8787 (fresh seeded data in `.devdata/`, pairing code printed, or fixed with
  `CMS_DEV_PAIRING_CODE`) plus `next dev` on :3000. `CMS_DEV_PIN` (default `2580`, `none` = no PIN check) is the
  simulated app PIN for unlocking remembered laptops. `CMS_DEV_IDLE_MINUTES` shortens the token idle timeout.
- E2E: `next build` produces `apps/web/out`; the devserver serves it with fresh seeded data and code `123456`;
  Playwright runs against :8787.
- APK: `pnpm --filter mobile bundle:web` builds the export, generates `_headers.json` and copies it into the module's
  `android/src/main/assets/web/`. Then the local release build runs.
