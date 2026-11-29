# Advocate Case Management System

A case diary for an advocate on insurance-company panels (MACT / motor accident claims). It tracks every case
assigned by an insurance company through the **Vakalatnama**, **Jawabdawa** (written statement) and
**Registration** queues, with case-wise documents (including a phone document scanner), a dashboard,
overdue reminders, search, Excel/PDF reports and a full audit trail.

It has two clients on one backend:

- **Web portal** (`apps/web`): Next.js for desk work, reports and bulk review.
- **Android app** (`apps/mobile`): Expo / React Native for use in court and on the move. It includes a multi-page document scanner and an offline upload queue.
- **Backend** (`supabase/`): Postgres with Row Level Security, Auth, Storage, Edge Functions and pg_cron.

Every business rule (state transitions, queue membership, duplicate checks, ageing) is enforced **in the
database**. Both apps use the same typed API package, so the web portal and the Android app can't drift apart.

---

## Architecture

```mermaid
flowchart LR
  subgraph Clients
    W[apps/web<br/>Next.js 15]
    M[apps/mobile<br/>Expo Android]
  end
  subgraph Shared packages
    S[packages/shared<br/>enums · zod schemas · state machine · contract]
    A[packages/api<br/>typed queries/mutations · TanStack Query hooks]
    T[packages/db-types<br/>generated DB types]
  end
  subgraph Supabase
    AU[Auth<br/>email + password]
    PG[(Postgres<br/>RLS · RPCs · queue views)]
    ST[(Storage<br/>case-documents, private)]
    EF[Edge Functions<br/>export-report · phone-login · purge-trash]
    CR[pg_cron<br/>overdue reminders · trash purge]
  end
  W --> A
  M --> A
  A --> S
  A --> T
  A -->|PostgREST / RPC, user JWT| PG
  A -->|signed URLs / uploads| ST
  A -->|sign-in| AU
  A -->|POST user JWT| EF
  EF -->|get_report as the user (RLS)| PG
  EF -->|service role: profile lookup, purge| PG
  EF -->|remove objects| ST
  CR -->|pg_net HTTP| EF
  CR --> PG
```

ASCII version:

```
 apps/web (Next.js)      apps/mobile (Expo Android)
          \                 /
           packages/api  (typed client, hooks)  ── packages/shared (schemas, state machine, contract)
                 |
   ┌─────────────┼───────────────────────────────────────────────┐
   │  Supabase   │                                               │
   │   Auth  ◄───┤                                               │
   │   PostgREST ─► Postgres: tables + RLS (owner_id = auth.uid())│
   │                 RPCs (state transitions, reports, dashboard) │
   │                 security_invoker queue views                 │
   │   Storage  (private bucket case-documents/<owner>/<case>/…)   │
   │   Edge Functions: export-report (XLSX/PDF, runs as the user) │
   │                   phone-login   (mobile-number sign-in)      │
   │                   purge-trash   (service role only)          │
   │   pg_cron: 06:00 IST overdue notifications, 06:30 IST purge  │
   └──────────────────────────────────────────────────────────────┘
```

## Repository layout

```
.
├── apps/
│   ├── web/                 Next.js App Router portal (Tailwind, shadcn/ui, Playwright e2e)
│   └── mobile/              Expo app (expo-router, document scanner, upload queue, eas.json)
├── packages/
│   ├── shared/              enums, zod schemas, state machine (transitions.ts), DB contract (contract.ts)
│   ├── api/                 Supabase client + typed functions + TanStack Query hooks (Vitest)
│   └── db-types/            generated database.types.ts (`pnpm db:types`)
├── supabase/
│   ├── config.toml          local stack + edge function settings
│   ├── migrations/          schema, RLS, RPCs, views, triggers, storage, cron
│   ├── seed.sql             demo data (2 users, 6+ companies, ~40 cases)
│   ├── tests/               pgTAP tests (225 assertions)
│   └── functions/
│       ├── _shared/         CORS, JSON helpers, client factories
│       ├── export-report/   XLSX (exceljs) + PDF (pdf-lib) report export
│       ├── phone-login/     sign in with mobile number + password
│       ├── purge-trash/     deletes documents trashed > 30 days ago (rows + objects)
│       └── tests/           node:test integration tests against the local stack
├── docs/
│   ├── DEPLOYMENT.md        production deployment, security, DPDP notes, go-live checklist
│   └── DOMAIN.md            state machine, queues, ageing rules, reports, BRD-gap decisions
└── package.json, pnpm-workspace.yaml, turbo.json, tsconfig.base.json
```

## Prerequisites

| Tool | Version | Needed for |
| --- | --- | --- |
| Node.js | 20 or newer (24 tested) | everything |
| pnpm | 11 (pinned via `packageManager`; `corepack enable`) | workspace install and scripts |
| Docker Desktop | running | local Supabase stack (`pnpm db:start`) |
| Java JDK | 17 or newer | Android device and emulator builds |
| Android SDK + `adb` / an emulator | API 34 or newer recommended | running the mobile dev build |
| EAS CLI | `npm i -g eas-cli` (16 or newer) | cloud APK/AAB builds |

The Supabase CLI is a workspace devDependency, so run it as `pnpm exec supabase …`. You don't need a global install.
Deno is **not** required. The local stack runs the edge functions in its own runtime.

## Quick start

```bash
pnpm install
pnpm db:start                       # starts Postgres, Auth, Storage, Edge runtime, Studio (Docker)
pnpm exec supabase status           # prints API URL, anon key, service_role key
```

Copy the env files and paste the **anon** key printed above. Never use the service_role key in an app.

```bash
cp apps/web/.env.example apps/web/.env.local      # NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY
cp apps/mobile/.env.example apps/mobile/.env      # EXPO_PUBLIC_SUPABASE_URL (10.0.2.2 for emulator) / EXPO_PUBLIC_SUPABASE_ANON_KEY
```

Run the web portal:

```bash
pnpm --filter web dev               # http://localhost:3000
```

Run the Android app. It needs a **development build**, because the document scanner is a native module and won't run in Expo Go:

```bash
pnpm --filter mobile android        # expo run:android → builds & installs the dev client on emulator/device
pnpm --filter mobile start:dev      # start Metro for the dev client (subsequent runs)
```

Edge functions are served by the local stack. The function list and `[functions.*]` settings are read at `pnpm db:start`.
After you add or rename a function, restart with `pnpm db:stop && pnpm db:start` (data is kept). Or, while you develop, run
`pnpm exec supabase functions serve` for hot reload. Stopping it removes the edge runtime until the next restart.

### Demo credentials (local seed only)

| User | Email | Password | Mobile |
| --- | --- | --- | --- |
| Demo advocate | `advocate@example.com` | `Password123!` | `9876543210` (+91) |
| Second tenant (RLS checks) | `other@example.com` | `Password123!` | none |

You can sign in with either the email or the mobile number. Mobile sign-in goes through the `phone-login` edge function.
Local emails (password reset and so on) are captured by Mailpit at http://127.0.0.1:54324. Studio is at http://127.0.0.1:54323.

## Scripts (repo root)

| Script | What it does |
| --- | --- |
| `pnpm dev` | `turbo run dev` (web + mobile dev servers) |
| `pnpm build` | build all packages/apps |
| `pnpm typecheck` / `pnpm lint` | TypeScript / ESLint across the workspace |
| `pnpm test` | unit tests: `packages/shared`, `packages/api` (Vitest), `apps/web` (Vitest), `apps/mobile` (Jest) |
| `pnpm db:start` / `pnpm db:stop` | start / stop the local Supabase stack |
| `pnpm db:reset` | re-create the local DB from migrations + `seed.sql`, then upload sample files for the seeded documents (`scripts/seed-files.mjs`) |
| `pnpm db:seed-files` | upload sample files for any `case_documents` row whose storage object is missing |
| `pnpm db:test` | pgTAP database tests (`supabase test db`) |
| `pnpm db:types` | regenerate `packages/db-types/src/database.types.ts` |
| `pnpm test:functions` | edge function integration tests (`node --test`) against the local stack |

## Testing

| Layer | Command | Notes |
| --- | --- | --- |
| Database (RLS, transitions, RPCs, jobs) | `pnpm db:test` | 225 pgTAP assertions; run `pnpm db:reset` first for clean seed data |
| Shared + API packages | `pnpm test` | Vitest; Supabase mocked |
| Edge functions | `pnpm test:functions` | 41 tests: every report × XLSX/PDF, auth/validation errors, RLS isolation, phone login (no enumeration), trash purge incl. storage |
| Web e2e | `pnpm --filter web e2e` | Playwright; needs the stack running + seed (`pnpm db:reset`) and the web env file |
| Mobile | `pnpm --filter mobile test` | Jest: upload queue, state logic |

A full local check looks like this:

```bash
pnpm db:reset && pnpm db:test && pnpm test:functions && pnpm typecheck && pnpm test && pnpm --filter web e2e
```

## Domain model (summary)

The full tables are in [docs/DOMAIN.md](docs/DOMAIN.md). The code source of truth is
[`packages/shared/src/transitions.ts`](packages/shared/src/transitions.ts), and the RPCs mirror it.

- **Lifecycle:** `allocated` → (`registration_pending`) → `closed` / `archived`. A new case is `allocated`, or `registration_pending` if *Needs registration?* is ticked. Closed and archived cases can be restored.
- **Vakalatnama:** `pending_receipt → received`.
- **Jawabdawa:** `pending_preparation → prepared → sent_to_company → signed_received`. Uploading a *Jawabdawa – Draft* document marks it prepared.
- **Registration:** `not_sent → sent → received_awaiting_decision → transferred | assigned_to_other`. Assigning to another advocate archives the case.
- **Queues** (only `allocated` cases, except Registration):
  - *Vakalatnama Pending*: vakalatnama is `pending_receipt`.
  - *Jawabdawa To Be Sent*: stage is `pending_preparation` or `prepared`.
  - *Jawabdawa Pending*: stage is `sent_to_company`.
  - *Registration Pending*: lifecycle is `registration_pending`.
  - *Archived / Closed*.
- **Ageing:** each queue shows *days pending*. A case is overdue when that is greater than the threshold in Settings (defaults: 15 days for Vakalatnama, 10 days for Jawabdawa, 30 days for Registration). A daily job creates in-app overdue notifications.
- **Documents:** private storage capped at 25 MB per file. Soft delete keeps files in a 30-day trash, and then the files are purged automatically.
- **Mandatory case fields:** company, appointment date, case title and claimant name. The duplicate warning (same company with the same appointment reference or claim number) can be overridden.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `pnpm db:start` fails / "Cannot connect to the Docker daemon" | Start Docker Desktop and wait until it is running, then retry. |
| Android emulator can't reach the API | Inside the emulator `localhost` is the emulator itself. Use `EXPO_PUBLIC_SUPABASE_URL=http://10.0.2.2:54321`. On a physical device use your computer's LAN IP, which must be on the same Wi-Fi, and allow port 54321 through the firewall. |
| Scanner button crashes or "native module not found" | The document scanner needs a **development build** (`pnpm --filter mobile android` or `eas build --profile development`). It does not work in Expo Go. |
| Edge function returns 404 "Function not found" | The runtime was started before the function existed. Run `pnpm db:stop && pnpm db:start` (data is kept), or `pnpm exec supabase functions serve` for hot reload. Note: stopping `functions serve` removes the edge runtime container. Run `db:stop`/`db:start` again to bring it back. |
| Mobile-number login says invalid credentials | Profile phone numbers must be in E.164 (`+919876543210`). `phone-login` accepts 10-digit, `0`-prefixed, `91`-prefixed and `+91` formats. |
| PDF report shows `?` instead of Hindi names | This is a known limitation: the PDF uses the built-in Helvetica (WinAnsi) font. Use the XLSX export for Unicode text. See `supabase/functions/export-report/pdf.ts`. |
| pgTAP failures after manual data edits | Run `pnpm db:reset`. The tests expect the pristine seed. |
| Port already in use (54321–54327) | Another Supabase project is running. Run `pnpm exec supabase stop --project-id <other>` or change the ports in `supabase/config.toml`. |

## Deployment

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). It covers Supabase Cloud (Mumbai region), Vercel, EAS Android builds, backups,
the security checklist, DPDP Act 2023 notes and the go-live checklist.
