# Web portal (`apps/web`) — phone-server edition

The advocate's Android phone is the backend. It serves this portal as **static files** over Wi-Fi or its hotspot
(e.g. `http://192.168.43.1:8080`), and the portal calls the phone's `/api/*` on the same origin. Design and protocol:
[`docs/PHONE_SERVER.md`](../../docs/PHONE_SERVER.md) and `PHONE_HTTP` in `packages/shared/src/engine.ts`.

Next.js 15 App Router with `output: 'export'` and `trailingSlash: true`. Every page is a client component; there is
no middleware, `headers()`, rewrites or image optimisation. Data access goes only through `@cms/api`:
`createHttpClient({ baseUrl: process.env.NEXT_PUBLIC_API_BASE ?? '' })` in `lib/cms-client.ts`.

## Routes
| Page | Path |
|---|---|
| Pairing (replaces login / forgot / reset password) | `/pair/?next=<path>&reason=idle\|expired\|logout` |
| Dashboard, All cases, New case | `/dashboard/`, `/cases/?q=…`, `/cases/new/` |
| Case detail / edit | `/cases/view/?id=<uuid>&tab=overview\|tracking\|documents\|activity`, `/cases/edit/?id=<uuid>` |
| Queues (pre-rendered with `generateStaticParams`) | `/queues/{my_allocated,vakalatnama_pending,jawabdawa_to_send,jawabdawa_pending,registration_pending,archived}/` |
| Companies / company detail | `/companies/`, `/companies/view/?id=<uuid>` |
| Overdue, Reports, Notifications, Settings | `/overdue/`, `/reports/`, `/notifications/`, `/settings/` |

Build links with the helpers in `lib/routes.ts` (`caseHref`, `caseEditHref`, `companyHref`, `queueHref`, `pairHref`).
Pages that read `useSearchParams()` are wrapped in `<Suspense>`, which the static export requires.

## Pairing and session
- `/pair` takes the 6-digit code shown in the phone app's **Web portal** screen. The field accepts digits only and
  supports paste. The device name defaults from the user agent, e.g. "Chrome on Windows".
- Errors: a wrong code; `TOO_MANY_ATTEMPTS` (shows the minutes from `Retry-After`); and NETWORK ("Cannot reach your
  phone", with tips: same Wi-Fi or the phone's hotspot, and the web portal started in the app).
- The token is kept in `sessionStorage` (`cms.phone.token`), so it is scoped to one tab.
- App shell guard (`components/app/app-shell.tsx`):
  - A stored token is verified once with `GET /api/session`.
  - When unpaired, or after **any 401** (the transport flips the auth state), the portal goes to `/pair/?next=<page>`.
    `next` is sanitised by `lib/safe-next.ts`, so open redirects are rejected.
- The header shows "Connected to phone" and a **Disconnect** button (`POST /api/logout`).
- Idle handling:
  - The phone expires tokens after 30 idle minutes.
  - The client (`components/app/idle-timeout.tsx` + `lib/idle-timeout.ts`) warns 60 s before 30 minutes of inactivity
    in any tab, then logs out. While the advocate is active, it pings `/api/session` at most every 5 minutes.
- Live refresh: `useLiveUpdates()` (long-poll `/api/changes`) in the app shell invalidates every query after a change
  on the phone. The notification bell toasts new unread notifications.

## Documents and reports
- **Upload**: uses `uploadDocument` from `@cms/api`, an XHR `POST /api/upload` with real progress. Files go one at a
  time through `lib/upload-queue.ts`.
- **Preview**:
  - Images: `<img>` on a one-time ticket URL (`useDocumentUrl`).
  - PDFs: fetched through the ticket and shown from a `blob:` URL in an `<iframe>`. The phone sends
    `X-Frame-Options: DENY`, so the ticket URL itself cannot be framed.
- **Download**: a ticket with `download: true`.
- **Reports**: `exportReport` returns bytes, which the browser saves as a Blob download (`lib/utils.ts`
  `downloadBlob`).

## CSP without middleware: `out/_headers.json`
`pnpm build` runs `next build && node scripts/generate-headers.mjs`. The script walks `out/`, hashes every inline
executable `<script>` of each HTML file (sha256, base64) and writes:

```json
{ "/cases/view/": { "Content-Security-Policy": "default-src 'self'; script-src 'self' 'sha256-…' …; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'" } }
```

Key format:
- `out/index.html` → `"/"`
- `out/<dir>/index.html` → `"/<dir>/"` (route path with a trailing slash, no query string)
- any other `out/<path>.html` → `"/<path>.html"`, e.g. `"/404.html"`, which is served for unknown paths

The phone's Kotlin static server and `apps/devserver` look up the key of the file they resolved and add its headers.
`_headers.json` itself must never be served. Scripts have no `'unsafe-inline'`. Styles keep `'unsafe-inline'`
because React `style={}`, Radix and Recharts use inline styles.

## Develop
```sh
# terminal 1: phone simulator on :8787 (fresh seeded data, fixed code, CORS for next dev)
CMS_DEV_CORS_ORIGIN=http://localhost:3000 CMS_DEV_PAIRING_CODE=123456 pnpm --filter devserver start --fresh
# terminal 2: next dev on :3000, calling the devserver (the dev script sets NEXT_PUBLIC_API_BASE=http://localhost:8787)
pnpm --filter web dev
```
Open http://localhost:3000 and pair with `123456`.

The CSP from `_headers.json` only applies when the export is served by the devserver or the phone. Never set
`NEXT_PUBLIC_API_BASE` for `next build`: the export must call its own origin.

## Build and test
```sh
pnpm --filter web typecheck
pnpm --filter web lint
pnpm --filter web test     # vitest: idle timeout, upload queue, headers generator, safe-next, device name, filters
pnpm --filter web build    # → out/ + out/_headers.json
pnpm --filter web e2e      # builds, then runs Playwright against the devserver serving out/ on :8787
E2E_SKIP_BUILD=1 pnpm --filter web e2e   # reuse an existing out/
```

E2E setup:
- Playwright's `webServer` runs
  `pnpm --filter devserver start --fresh --static <abs>/out --data e2e/.tmp/devdata` with `CMS_DEV_PAIRING_CODE=123456`
  and `PORT=8787`. The `baseURL` is http://localhost:8787.
- Tests get a paired tab through the `test` fixture in `e2e/fixtures.ts`. It pairs via `/api/pair` and seeds
  `sessionStorage` once per tab.
- Pairing and logout tests use `test.use({ paired: false })`.
- When reusing a running devserver (outside CI), start it with `--fresh` and code `123456`.

To ship in the APK, `pnpm --filter mobile bundle:web` copies `out/` (including `_headers.json`) into the native
module's assets.
