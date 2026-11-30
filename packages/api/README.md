# @cms/api (phone-server edition)

The data layer for the phone app and the web portal. Every function takes a `CmsClient` as its first argument. A
`CmsClient` is a **transport** to the engine (`@cms/engine`, SQLite on the phone). Supabase is gone.

| Entry | Contents |
|---|---|
| `@cms/api` | everything below, plus the hooks |
| `@cms/api/core` | React-free: transports, functions, errors, `queryKeys` |
| `@cms/api/hooks` | React / TanStack Query v5 bindings |
| `@cms/api/http` | `createHttpClient` (browser). Imports nothing from `@cms/engine` |
| `@cms/api/local` | `createLocalClient` (phone). Only `import type` from `@cms/engine` |

## Creating a client

### Phone (in-process engine)
```ts
import { createLocalClient } from '@cms/api/local';
const client = createLocalClient(engine, {
  platform,            // @cms/engine Platform; required for exportReport (PDF/XLSX temp files)
  moveUploads: false,  // default for fileUri uploads: copy (false) or move (true) the picked file
});
```
- `client.auth.getState()` is always `'unlocked'`. The app handles its own PIN lock above this layer.
- Every engine error is rethrown as a `CmsError` with the same `code`, `message` and `detail`.

### Browser (web portal served by the phone)
```ts
import { createHttpClient } from '@cms/api/http';
const client = createHttpClient({
  baseUrl: process.env.NEXT_PUBLIC_API_BASE ?? '', // '' = same origin (production: the phone serves the portal)
  // storage: sessionStorage by default (memory fallback); persistentStorage: localStorage (remembered tokens).
  // tokenKey: 'cms.phone.token'
  // fetch, XMLHttpRequest (null = always fetch), requestTimeoutMs (60 s), longPollSeconds (25), backoff {initialMs 1000, maxMs 30000}
});
```
- Auth state: `'unknown'` (a token is stored but not checked yet), `'unpaired'` or `'paired'`. Any 401 clears the
  token and emits `'unpaired'`, so the portal should go to `/pair`. A successful authenticated request sets `'paired'`.
- `client.auth.pair(code, deviceName?)`: the code must have 6 digits (spaces and dashes are ignored). A malformed code
  throws VALIDATION locally, a wrong code AUTH, and a locked pairing TOO_MANY_ATTEMPTS (`err.retryAfterSeconds`).
- `client.auth.pair(code, { deviceName?, remember? })`: with `remember` the phone issues a remembered token (30 days)
  that is kept in `localStorage`; otherwise (or when the phone does not grant it) in `sessionStorage`. On load the
  token is read from `localStorage` first, then `sessionStorage`.
- `'locked'`: a 401 with `detail: 'LOCKED'` (a remembered laptop that was idle) keeps the token and emits `'locked'`;
  only `client.auth.unlock(pin)` (`POST /api/unlock`, hook `useUnlock`) or a successful `checkSession()` leave it.
  While locked the long-poll pauses. `client.auth.lock()` locks a remembered laptop now (`POST /api/lock`) or
  disconnects an ordinary one. `client.auth.isRemembered()`.
- `client.auth.logout()`: sends `POST /api/logout` (best effort) and forgets the token (both storages).
- `client.auth.checkSession()`: calls `GET /api/session` and returns `'paired'`, `'unpaired'` or `'locked'`. It throws NETWORK when
  the phone cannot be reached.
- `client.health()` (no auth), `client.session()` (returns the `PairedDevice`), `client.absoluteUrl(path)`.
- Methods not in `HTTP_ALLOWED_METHODS` are refused locally with NOT_FOUND.
- When the phone cannot be reached, calls throw `CmsError('NETWORK', 'Cannot reach your phone. Check that the web portal is running and you are on the same network.')`.

### `CmsClient` interface
```ts
interface CmsClient {
  kind: 'local' | 'http';
  call<M extends EngineMethodName>(method: M, args: EngineArgs<M>): Promise<EngineResult<M>>;
  uploadDocument(p: TransportUploadParams): Promise<UploadResult>;
  documentUrl(documentId: string, opts?: { download?: boolean }): Promise<string>;
  exportReport(req: ReportRequest): Promise<ExportedFile>;
  subscribeChanges(cb: (version: number) => void): () => void;
  auth: { getState; subscribe; isPaired; pair; logout; checkSession };
}
interface ExportedFile { fileName: string; mimeType: string; data?: ArrayBuffer /* http */; path?: string; uri?: string /* local */ }
```
- `documentUrl` on http returns an absolute ticket URL (`/api/files/<ticket>`). It is valid for 5 minutes and needs no
  auth header, so you can put it straight into `<img>`, `<iframe>` or `<a>`. On local it returns the stored file's
  `file://` URI.
- `subscribeChanges` on local uses `engine.onChange`. On http it reads `get_change_version` and then long-polls
  `GET /api/changes?since=&wait=25`. After an error it backs off from 1 s, doubling up to 30 s. While unpaired it
  pauses and resumes after pairing. Unsubscribing aborts the pending poll.

## Functions (same names as before unless noted)
- **Cases:** `listQueue(client, queue, {page, pageSize, sort, filters, search})` → `list_queue`;
  `searchCases` → `search_cases`; `getCase` → `get_case`; `getActivity(client, caseId, {limit})` → `get_activity`;
  `createCase` returns `{status:'created'|'duplicate'}`; `updateCase(client, id, patch, {allowDuplicate})`;
  `duplicateCaseCodes(err)` reads the codes from `detail`, or from `message` when `detail` has none;
  `performAction` and `buildActionCall` keep zod validation. Method names and `p_` args are the same as the old RPCs.
- **Companies:** `listCompanies`, `getCompany`, `createCompany`, `updateCompany`, `setCompanyStatus`,
  `deleteCompany`, `companyCaseCount`. The messages now come from the engine, e.g. DUPLICATE 'A company with this
  name already exists.' and VALIDATION 'Company has cases; mark it Inactive instead.'.
- **Documents:** `listCategories`, `createCategory`, `listDocuments(client, caseId, {includeDeleted, onlyDeleted})`,
  `validateUpload(fileName, size, mime?)`, `uploadDocument`, `updateDocument`, `renameDocument`,
  `recategorizeDocument`, `softDeleteDocument`, `restoreDocument`.
  - `uploadDocument(client, { caseId, categoryId, fileName, mimeType?, body?, fileUri?, sizeBytes?, move?, onProgress? })`
    returns `{ documentId, storagePath, mimeType, sizeBytes }`.
    - Web: pass `body` (a Blob, ArrayBuffer or Uint8Array). XHR reports real progress.
    - Phone: pass `fileUri`, a picker or camera URI; the engine copies or moves it. Pass `sizeBytes` too if you want
      the 25 MB check to happen before the import.
  - **NEW** `getDocumentUrl(client, documentId, { download? })` replaces `getSignedUrl`. `getSignedUrl(client,
    documentId, _expiresIn, {download})` remains as a deprecated alias, but **it now takes a document id, not a
    storage path**.
  - `downloadDocument(client, documentId)` returns a Blob on http only (on local it throws VALIDATION; use
    `getDocumentUrl` there).
- **Dashboard and notifications:** `getDashboard`, `listNotifications`, `unreadNotificationCount`,
  `markNotificationRead`, `markAllNotificationsRead`.
- **Settings:** `getSettings`, `updateSettings`, both validated with `settingsSchema`.
- **Reports:** `getReportData`; `exportReport(client, req)` returns an `ExportedFile`.
  - Web: `new Blob([f.data!], { type: f.mimeType })`.
  - Phone: share `f.uri`.
- **Profile, pairing and changes (NEW):** `getProfile`, `updateProfile(client, {full_name?, email?, phone?})`,
  `getAuthState`, `pair`, `logout`, `checkSession`, `getChangeVersion`, `subscribeChanges`.
  - In `updateProfile`, `''` or null clears a field and phone numbers are normalised to +91 E.164.
  - `isPhoneIdentifier` and `normalizePhone` are kept.
- **Types:** `Paged`, `CaseDetail`, `CaseDocumentWithCategory` and `QueueName` now come from `@cms/shared` and are
  re-exported from here.

## Errors
`CmsError { code, message, detail, fieldErrors?, status?, retryAfterSeconds? }`. The codes are `ENGINE_ERROR_CODES`
(INVALID_TRANSITION, NOT_FOUND, VALIDATION, COMPANY_INACTIVE, DUPLICATE, AUTH, TOO_MANY_ATTEMPTS, STORAGE, UNKNOWN)
plus NETWORK.
- `toCmsError` handles: EngineError-shaped objects, `EngineErrorBody` JSON, ZodError (VALIDATION with
  `fieldErrors`), fetch network TypeErrors and AbortError/TimeoutError (NETWORK), and `'CODE: detail'` strings.
- Also exported: `CMS_ERROR_MESSAGES`, `CMS_ERROR_CODES`, `NETWORK_ERROR_MESSAGE`, `TOO_MANY_ATTEMPTS_MESSAGE`,
  `fromZodError`, `parseOrThrow`, `isCmsError`, `errorFromResponse`.
- `sqlState` was removed; use `status`, which holds the HTTP status.

## Hooks
`CmsClientProvider` / `useCmsClient` and every data hook keep their names, variables and invalidation. These hooks
are new or changed:
- `useAuthState()`: a reactive `AuthState` (built on `useSyncExternalStore`).
- `usePair()`: takes `{ code, deviceName? }` and clears the query cache on success.
- `useLogout()`, with the alias `useUnpair()`: clears the query cache.
- `useProfile()` / `useUpdateProfile()`: `useProfile` now returns `Profile`, no longer `Profile | null`.
- `useChangeVersion()`.
- `useLiveUpdates(onChange?, { debounceMs = 300, enabled = true })` replaces `useRealtimeNotifications`.
  - Mount it once. It works with both transports.
  - On each change it calls `onChange(version)`, then invalidates every `['cms', …]` query (debounced). Document-URL
    queries are excluded, so an open preview does not reload.
- `useDocumentUrl(documentId, { download? })` replaces `useSignedUrl`. The URL is cached for 4 minutes.
  `useSignedUrl(documentId)` remains as a deprecated alias.
- `useUploadDocument()` takes the new `UploadDocumentParams` (`body` or `fileUri`).

**Removed:** `useSession`, `useSignIn`, `useSignOut`, `useSendPasswordReset`, `useUpdatePassword`, `useChangePassword`,
`useSetProfilePhone`, `useRealtimeNotifications`, along with `signIn`, `signOut`, `sendPasswordReset`,
`updatePassword`, `changePassword`, `setProfilePhone`, `getSession`, `getUser`, `subscribeNotifications`,
`createCmsClient`, `getClientConfig`, `registerClientConfig`, `CmsAuthStorage`, `buildStoragePath`,
`registerUploadedDocument`, `finalizeUploadedDocument` and `CASE_DETAIL_SELECT`.

## Query keys
These keys are unchanged. Additions: `queryKeys.changes()` and `queryKeys.documents.url(documentId, download)`.
`queryKeys.auth.session()` remains, deprecated.

## Tests
`pnpm --filter @cms/api test` runs the suite. It uses a mocked fetch and XHR for the http client, a fake engine for the
local client, and a recording mock client for the wrapper functions.
