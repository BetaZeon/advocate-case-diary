# Advocate Case Management System: phone-server edition

A case diary for an advocate on insurance-company panels (MACT / motor accident claims). It tracks every case
through the **Vakalatnama**, **Jawabdawa** and **Registration** queues, with case-wise documents (including a
multi-page scanner), a dashboard, overdue reminders, search, Excel/PDF reports and a full audit trail.

**No server, no deployment.** The advocate's Android phone is the whole backend:

- **Data stays on the phone.** Cases and documents are kept in SQLite and app storage. The app works fully offline.
- **The phone serves the web portal.** Tap **Web portal → Start**, connect the laptop to the phone's hotspot (or
  the same Wi-Fi), open the address shown (e.g. `http://192.168.43.1:8080`), and type the 6-digit code shown on the
  phone. Changes appear on both sides within seconds.
- **Backups.** The app backs up daily to the advocate's own Google Drive, and can also write a `.cdbackup` file the
  advocate can save anywhere. Restore works from either.

> The earlier Supabase (cloud) edition is on the `main` branch, unchanged.

## Layout
| Path | What |
|---|---|
| `packages/shared` | enums, state machine, zod schemas, engine contract and HTTP protocol (`src/engine.ts`) |
| `packages/engine` | `@cms/engine`: SQLite schema and every business rule, daily jobs, demo data, reports (XLSX, HTML→PDF), HTTP router, pairing |
| `packages/api` | `@cms/api`: the functions and TanStack Query hooks both apps use, over a local transport (phone) or an HTTP transport (browser) |
| `apps/mobile` | Android app (Expo SDK 58): the engine on expo-sqlite, PIN lock, Web portal screen, backup; native LAN server in `modules/local-server` (Kotlin) |
| `apps/web` | Web portal (Next.js static export), bundled into the APK |
| `apps/devserver` | Phone simulator on the Mac: runs the engine on `node:sqlite` and serves the portal plus `/api` on :8787 (dev and e2e) |

Design and security rules: [docs/PHONE_SERVER.md](docs/PHONE_SERVER.md). Domain rules: [docs/DOMAIN.md](docs/DOMAIN.md).

## Quick start (Mac)
```bash
pnpm install
pnpm dev:server                      # phone simulator on http://localhost:8787 (demo data; prints the pairing code)
pnpm --filter web dev                # web portal with hot reload on http://localhost:3000, talking to the simulator
```

## Tests
```bash
pnpm typecheck && pnpm lint && pnpm test   # shared, engine, api, devserver, web unit, mobile
pnpm --filter web e2e                      # Playwright against the simulator serving the static export
```

## Android APK
```bash
pnpm build:apk    # bundles the web portal, runs expo prebuild, then gradle assembleRelease
# → apps/mobile/android/app/build/outputs/apk/release/app-release.apk
```
Signing, Google Drive backup setup (Google Cloud OAuth client), and testing the portal from the emulator are covered
in [apps/mobile/README.md](apps/mobile/README.md).
