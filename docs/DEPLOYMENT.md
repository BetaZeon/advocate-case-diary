# Deployment Guide

Production deployment uses three parts:

- **Supabase Cloud** for the database, auth, storage, edge functions and cron
- **Vercel** for the web portal
- **EAS Build** for the Android app

Nothing in this repository is deployed automatically. Follow these steps once per environment. Ideally you keep two environments, `staging` and `production`.

> **Golden rule:** the **service role key** (or any `sb_secret_…` key) must never go into a client app, a `NEXT_PUBLIC_*` /
> `EXPO_PUBLIC_*` variable, a git commit or a chat message. Only the edge functions (where it's injected automatically) and
> the Vault secret used by the purge cron job need it.

---

## 1. Supabase Cloud

### 1.1 Create the project

1. Create an organisation and project at <https://supabase.com/dashboard>.
2. Choose the **Region: South Asia (Mumbai) `ap-south-1`**. This keeps the personal and medical data of Indian claimants in India, which is good practice under the DPDP Act and what insurer clients expect. You can't change the region later.
3. Use a strong database password and store it in your password manager. Choose the **Pro plan** (or higher) for production. You need it for daily backups, PITR and no auto-pausing.

### 1.2 Link and push the schema

```bash
pnpm exec supabase login
pnpm exec supabase link --project-ref <project-ref>
pnpm exec supabase db push            # applies supabase/migrations/* in order
```

- **Do not** run `seed.sql` in production. It creates demo users with known passwords. (`db push` does not seed unless you pass `--include-seed`.)
- The migrations create these:
  - the `case-documents` private bucket (25 MiB limit, allowed MIME types) and its storage policies
  - the `generate-overdue-notifications` cron job (00:30 UTC = 06:00 IST)
  - the `purge-trash` cron job (01:00 UTC = 06:30 IST), which reads its URL and key from Vault (see 1.4)
- Afterwards, regenerate the types if the schema changed: `pnpm exec supabase gen types typescript --linked > packages/db-types/src/database.types.ts`.

### 1.3 Deploy the edge functions

```bash
pnpm exec supabase functions deploy export-report
pnpm exec supabase functions deploy phone-login --no-verify-jwt
pnpm exec supabase functions deploy purge-trash --no-verify-jwt
```

`supabase/config.toml` already sets `verify_jwt` for each function (`export-report` true, the other two false). The flags above
make the setting explicit in case the config isn't picked up.

| Function | verify_jwt | Why |
| --- | --- | --- |
| `export-report` | true | Requires a signed-in user. It also calls `auth.getUser()` and runs `get_report` **with the caller's token**, so RLS limits rows to that user. |
| `phone-login` | false | It's called before a session exists, with the anon key. It returns the same 401 for every failure and pads every response to about 1 s, so attackers can't enumerate users. It also throttles brute force (see *Phone-login throttling* below). |
| `purge-trash` | false | The function itself requires the exact service-role or secret key. The gateway JWT check would accept *any* signed-in user's token, so the function's own check is stricter. |

`SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are injected into functions automatically. No extra secrets are
needed. If you later rotate to the new API keys (`sb_publishable_…` / `sb_secret_…`), `purge-trash` also accepts keys from
`SUPABASE_SECRET_KEYS`. In that case, also update the Vault secret in 1.4.

`export-report` bundles its PDF fonts as static files (`static_files` in `supabase/config.toml`): Noto Sans (Latin subset) and
Noto Sans Devanagari Regular/Bold, SIL OFL 1.1 (licences in `supabase/functions/export-report/fonts/`), about 480 KB in total. Text is
shaped with HarfBuzz (`npm:harfbuzzjs`, WebAssembly), so Hindi names render with correct conjuncts and matras. Fonts and the
HarfBuzz module load once per isolate; the first PDF after a cold start takes about 1 s longer. Each PDF embeds only the glyphs it uses.

#### Phone-login throttling

`phone-login` records every attempt in `private.login_attempts` (no client access) under three keys
(migrations `20261129000013_login_attempts.sql`, `20261129000017_login_throttle_tiers.sql`):

| Key | Limit | Purpose |
| --- | --- | --- |
| `pip:+<phone>\|<ip>` | 5 failures / 15 min → locked | primary lock: a guesser only locks **their own IP** for that number |
| `ip:<ip>` | 20 failures / 15 min → locked | one IP spraying many numbers |
| `phone:+<phone>` | 50 failures / 1 hour → locked | a distributed attack against one number |

In addition, before checking a password, the function waits `100 ms × 2^(n−1)` (max **5 s**), where n is the number's failures
in the last 15 minutes (`login_backoff_ms`). This slows a distributed attack without letting one attacker hard-lock the real user's
number. A wrong guess from IP A therefore never stops the advocate signing in from IP B. Failures count after the key's last
success, and successes reset the delay. The IP is the first `x-forwarded-for` entry.

A locked key gets `429 {"error":"TOO_MANY_ATTEMPTS"}` with `Retry-After: 900`, and the password is not checked. A GoTrue 429 (Auth
rate limit) becomes the same 429. Failures for *unknown* numbers are recorded too, so locks and delays never reveal whether a
number is registered. The apps show "Too many attempts. Try again in 15 minutes."

- Admin unlock, in the SQL editor: `select public.clear_login_attempts('phone:+919876543210');` (also `pip:+919876543210|<ip>` / `ip:<ip>`).
  See what is locked with `select key, count(*) from private.login_attempts where not success and attempted_at > now() - interval '1 hour' group by 1 order by 2 desc;`
- Old rows are deleted daily by the pg_cron job `purge-login-attempts` (02:00 UTC, keeps 7 days).
- Limits: `x-forwarded-for` can carry a client-supplied first entry, so an attacker who rotates it avoids the IP tiers and
  only meets the per-number delay and the 50/hour lock. A determined distributed attacker can still lock **phone** login for an
  hour; email login is unaffected.
- **Recommended for production:** turn on **CAPTCHA protection** (Dashboard → Authentication → Attack Protection, hCaptcha or
  Cloudflare Turnstile). GoTrue then requires a `captchaToken` on email sign-in and password-reset requests. phone-login calls
  GoTrue's password grant server-side, so to cover it too, verify the token in the function (hCaptcha `siteverify` /
  Turnstile `siteverify`) before the password check, and pass `captchaToken` from the login forms.

Smoke-test after deploying:

```bash
curl -i -X POST https://<ref>.supabase.co/functions/v1/purge-trash -H "Authorization: Bearer <anon key>"   # expect 401
```

### 1.4 Vault secrets for the purge cron job

Migration `20261129000010_cron_purge.sql` schedules `purge-trash` through `pg_net`. The job does nothing until both secrets exist.
Run this once in the SQL editor:

```sql
select vault.create_secret('https://<project-ref>.supabase.co', 'project_url');
select vault.create_secret('<service-role-key>', 'service_role_key');
```

To check it works:

```sql
select jobname, schedule, active from cron.job;                       -- generate-overdue-notifications, purge-trash
select * from cron.job_run_details order by start_time desc limit 10;  -- after the first run
select status_code, content from net._http_response order by id desc limit 5;  -- expect 200 {"purged":n,"orphans_removed":n,"storage_errors":[]}
```

When you rotate the key, run `update vault.secrets set secret = '<new key>' where name = 'service_role_key';` (or delete the secret and create it again).

<details><summary>Scheduling the job manually (only if you skipped the migration)</summary>

```sql
create extension if not exists pg_net;
select cron.schedule('purge-trash', '0 1 * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/purge-trash',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')),
    body := '{}'::jsonb, timeout_milliseconds := 60000)
  where exists (select 1 from vault.decrypted_secrets where name = 'project_url')
    and exists (select 1 from vault.decrypted_secrets where name = 'service_role_key');
$$);
```
</details>

### 1.5 Auth settings (Dashboard → Authentication)

| Setting | Value |
| --- | --- |
| Site URL | `https://<your-web-domain>` (e.g. `https://cases.example.in`) |
| Redirect URLs | `https://<your-web-domain>/**`, `cmsmobile://**` (the app scheme from `apps/mobile/app.config.ts`) |
| Email provider | enabled; **Confirm email: ON**; Secure email change: ON |
| Phone provider | not required. Mobile-number login uses `phone-login` (password based), not SMS OTP |
| Public sign-ups | **disabled** (*Allow new users to sign up*: OFF). Locally `supabase/config.toml` sets `[auth] enable_signup = false`. This is a single-advocate system; create the advocate's account as described below |
| Password policy | minimum length **10 or more** (never below 8, which `config.toml` and the apps enforce); require lowercase, uppercase, digits and symbols; enable **leaked-password protection** (HaveIBeenPwned, Pro plan) |
| Rate limits | keep the defaults or tighten them (for example, sign-in/sign-up: 30 per 5 min per IP; token refresh at the default) |
| JWT expiry | 3600 s (default). Refresh-token rotation is ON, with a reuse interval of 10 s |
| Sessions (Pro plan) | **Authentication → Sessions**: set a **time-box** (e.g. 7–30 days: users must sign in again after this long) and an **inactivity timeout** (e.g. 8–24 h). Both are recommended for a system holding client case files; they need the Pro plan. Optionally *single session per user* |
| Web inactivity timeout | built in (BRD §17.2): the web portal signs out after **30 minutes** without mouse, keyboard, touch or tab-visibility activity in any open tab, with a "Stay signed in" warning 1 minute before (`IDLE_TIMEOUT_MS` in `apps/web/lib/idle-timeout.ts`). The Supabase session settings above still apply server-side |
| SMTP | configure a custom SMTP provider (for example, Amazon SES in ap-south-1, Postmark or Zoho). The built-in mailer is rate-limited and not meant for production |
| Email templates | brand the *Invite user*, *Reset password* and *Change email* templates. The reset link must point to the web **`/reset-password`** page (the web sends `redirectTo = <site>/reset-password`; add it to Redirect URLs) or the app deep link |

#### Creating the advocate's account (sign-ups are disabled)

Use one of:

- **Dashboard invite:** **Authentication → Users → Add user → Send invitation** with the advocate's email. They open the email,
  land on the site, and set a password via **Forgot password** (`/reset-password`). Or use **Create new user** with a temporary
  password and *Auto confirm user*, then have them change it in **Settings → Change password** (which asks for the current password).
- **Admin API** (from a trusted machine, never from the apps):

  ```bash
  curl -X POST "https://<ref>.supabase.co/auth/v1/admin/users" \
    -H "apikey: <service role key>" -H "Authorization: Bearer <service role key>" -H "Content-Type: application/json" \
    -d '{"email":"advocate@firm.in","password":"<temporary strong password>","email_confirm":true,"user_metadata":{"full_name":"Adv. Name"}}'
  ```
  (`supabase.auth.admin.inviteUserByEmail(email)` sends an invitation instead.)

A trigger creates the `profiles` row and default reminder thresholds for every new auth user.

#### Mobile number for phone login

`profiles.phone` is what `phone-login` looks up. It is stored in **E.164** (`+919876543210`), is unique, and clients cannot
UPDATE it directly. Set it with:

- **The apps:** web **Settings → Profile → Mobile number** (and the mobile app's profile screen) call the RPC
  `set_profile_phone(p_phone text)`. It strips spaces/hyphens and a leading 0, assumes **+91** for 10-digit numbers, validates
  `^\+[1-9][0-9]{7,14}$`, and rejects a number already used by another account (`DUPLICATE`). Pass null/'' to clear it.
- **Dashboard:** **Authentication → Users → user → Phone**. A trigger normalises GoTrue's value to E.164 and copies it to
  `profiles.phone`; it only syncs the column that changed and never clears `profiles.phone`.

### 1.6 Storage check

- **Storage → Buckets:** `case-documents` exists and is **Private**, with a 25 MB limit and the PDF/JPEG/PNG/DOC(X)/XLS(X) MIME list.
- **Storage → Policies:** there are four policies on `storage.objects`, scoped to `(foldername(name))[1] = auth.uid()`.
- Upload a file from the web app, open it with a signed URL, and confirm that a logged-out request to the object URL fails.
- `register_document` only accepts a `storage_path` whose object exists in `case-documents`, and records the size and MIME type
  from the object's metadata, not from the client.
- **Orphan sweep:** uploads whose registration never completed (app killed, network lost) leave objects with no
  `case_documents` row. The daily `purge-trash` run lists them with `list_orphan_storage_objects('24 hours')` (service role only;
  objects younger than 24 h are skipped so in-flight uploads are safe) and deletes them, reporting
  `{ purged, orphans_removed, storage_errors }`. Trashed documents are *not* orphans; they are purged after 30 days as before.

### 1.7 Network and database hardening

- **Settings → Database → Network restrictions:** allow only the IPs you administer from. The apps use the HTTPS API, not direct DB connections.
- **SSL enforcement:** ON.
- Run **Advisors → Security** and **Performance** and resolve any warnings before go-live.

---

## 2. Web portal on Vercel

1. Import the Git repository into Vercel and set the **Root Directory** to `apps/web`. Vercel detects the pnpm workspace and installs from the repo root.
2. Use these build settings:
   - Framework preset: **Next.js**
   - Install command: `pnpm install --frozen-lockfile` (the default with a `pnpm-lock.yaml`)
   - Build command: `cd ../.. && pnpm turbo run build --filter=web` (Turbo builds the workspace dependencies first). `pnpm build` inside `apps/web` also works, because the internal packages are consumed as TypeScript source.
   - `apps/web/next.config.ts` already sets `transpilePackages: ['@cms/shared', '@cms/api', '@cms/db-types']`. Keep it, or the workspace packages won't compile.
3. Set these environment variables for Production and Preview:
   - `NEXT_PUBLIC_SUPABASE_URL` = `https://<project-ref>.supabase.co`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY` = the project's anon (or publishable) key
   - **Do not** add the service role key. The web app never needs it.
4. Domain: add the custom domain. Vercel provisions HTTPS automatically. Update the Supabase **Site URL** and **Redirect URLs** to match (1.5).
5. Preview deployments should point at a **staging** Supabase project, not production.

---

## 3. Android app with EAS

`apps/mobile/eas.json` defines these profiles:

| Profile | Output | Use |
| --- | --- | --- |
| `development` | APK with the dev client | Local development (the scanner needs a dev build) |
| `preview` | APK, internal distribution | Sideload or share for UAT |
| `production` | AAB (app bundle) | Google Play |

```bash
npm i -g eas-cli && eas login
cd apps/mobile
eas init                                  # once: links the Expo project (writes the projectId)
eas build -p android --profile preview    # installable APK for testing
eas build -p android --profile production # AAB for Play Store
eas submit -p android --profile production  # optional: upload to Play Console
```

- **Environment variables:** set them per environment with EAS:
  ```bash
  eas env:create --environment production --name EXPO_PUBLIC_SUPABASE_URL --value https://<ref>.supabase.co --visibility plaintext
  eas env:create --environment production --name EXPO_PUBLIC_SUPABASE_ANON_KEY --value <anon key> --visibility plaintext
  ```
  (On older EAS CLI versions use `eas secret:create`.) `EXPO_PUBLIC_*` values are compiled into the app, so they're **public**. Only the anon key belongs there.
- **Signing:** let EAS generate and manage the Android keystore (the default). Download a backup with `eas credentials` and store it in your password manager, because losing it means you can't update the Play listing. Enable **Play App Signing** in the Play Console.
- **Versioning:** `eas.json` uses `appVersionSource: local`. Before each store build, bump `version` (user-facing, e.g. `1.1.0`) and `android.versionCode` (an integer that must increase) in `apps/mobile/app.config.ts`. You can also switch to `appVersionSource: remote` with `autoIncrement: true` in the production profile.
- **Local build** (no EAS cloud): `eas build -p android --profile preview --local`. This needs Java 17 or newer and the Android SDK.

---

## 4. Backup and restore policy

| Item | Policy |
| --- | --- |
| Database | Supabase **daily backups** (Pro plan: 7-day retention). **Enable Point-in-Time Recovery** (add-on). It gives a recovery point objective of a few minutes and is recommended because this is a legal records system |
| Logical export | Weekly `pnpm exec supabase db dump --linked -f backup-$(date +%F).sql` (plus `--data-only` for data), encrypted (e.g. `age`/`gpg`) and kept in a separate account or region-restricted storage for at least 90 days |
| Storage objects | Not covered by DB backups. Sync the `case-documents` bucket weekly using the S3-compatible endpoint (e.g. `rclone sync` to an encrypted bucket in India) |
| Restore test | **Quarterly.** Restore the latest backup into a scratch project, run `pnpm db:test` against it (or spot-check counts), open sample documents, and record the date and result |
| Retention after deletion | Trashed documents are recoverable for 30 days, then purged (rows and objects). Backups may still hold them until the backup expires. Mention this in the privacy notice |

---

## 5. Security checklist

- [ ] The service role key appears only in the edge function environment (automatic) and in Vault. `grep -r service_role apps/` finds nothing.
- [ ] RLS is enabled on every public table and verified by the pgTAP suite (`pnpm db:test`, including cross-tenant isolation tests). The edge function tests verify that `export-report` respects RLS.
- [ ] Storage bucket is private, and object paths are scoped to `auth.uid()`.
- [ ] HTTPS only. Supabase and Vercel enforce TLS, and the app uses `https://` URLs (no cleartext traffic in production Android builds).
- [ ] Public sign-ups are disabled, email confirmation is on, and the strong password policy and leaked-password check are on.
- [ ] Auth rate limits are reviewed, and `phone-login` returns uniform 401s with constant-time padding and throttles per (phone, IP), per IP and per phone with backoff (429); CAPTCHA considered.
- [ ] Clients cannot hard-delete cases or audit rows (activity, documents, tracking, notifications): verified by `01_security.test.sql`.
- [ ] Web security headers are present: `curl -I https://<your-web-domain>/login` shows `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, and a `Content-Security-Policy` whose `script-src` is `'self' 'nonce-<random>' 'strict-dynamic'` (a new nonce on every response, set in `apps/web/middleware.ts`; no `'unsafe-inline'` for scripts). Styles keep `'unsafe-inline'` (inline style attributes from React/Radix/Recharts). Every page renders dynamically so it can carry the nonce. Set `NEXT_PUBLIC_SUPABASE_URL` at build time, because the CSP's `connect-src`/`img-src`/`frame-src` are derived from it.
- [ ] Supabase session time-box and inactivity timeout configured (Pro plan, see 1.5).
- [ ] Network restrictions on direct DB access, and SSL enforced.
- [ ] Dependencies are audited (`pnpm audit`) before each release.
- [ ] Dashboard access: every Supabase, Vercel and Expo account member uses **2FA**, and the team list follows least privilege.
- [ ] **Future:** app-level 2FA (TOTP MFA through Supabase Auth) for the advocate's account.

---

## 6. DPDP Act 2023 notes (India)

The system processes **personal data** of claimants, opposite parties and company contacts. Case documents can include **medical records, FIRs and
injury or death details**. The DPDP Act 2023 doesn't define a separate "sensitive" class, but this data is high-risk and needs care.

- **Role:** the advocate (or firm) is the **Data Fiduciary**. Supabase, Vercel and Expo are **Data Processors**, so sign their DPAs.
- **Purpose limitation:** use the data only to handle the insurer's legal matters. Don't use it for marketing or analytics.
- **Data residency:** host the database and storage in Mumbai (`ap-south-1`). Note that Vercel edge and EAS build servers may sit outside India. They hold no case data, only code and the public anon key.
- **Retention:** keep closed and archived cases only as long as professional and legal obligations require (for example, the limitation period plus the firm's record policy). Document that period, and periodically delete or anonymise cases beyond it. The 30-day document trash purge is automatic.
- **Security safeguards:** RLS, a private bucket, TLS, backups, least-privilege access, and an audit trail (`case_activity`) for every state change and document action.
- **Breach handling:** if a personal-data breach happens, contain it (rotate keys, revoke sessions with `auth.admin.signOut` or by rotating the JWT secret), assess it, and **notify the Data Protection Board of India and the affected Data Principals** as the DPDP Rules require (initial intimation without delay, then a detailed report within 72 hours). Keep an incident log.
- **Data Principal rights:** have a process to answer requests for access, correction or erasure, routed through the insurer client where they are the primary fiduciary.
- **Devices:** the Android app caches lists for offline viewing, and the upload queue holds scans until they upload. Recommend a device lock screen, and clear the app data on lost devices by revoking sessions.

---

## 7. Monitoring

- **Supabase:**
  - **Reports** (API, Auth, Storage, DB), and **Logs Explorer** for Postgres, Auth and Edge Functions
  - set alerts for CPU and disk use
  - check `cron.job_run_details` weekly for failures of `generate-overdue-notifications` and `purge-trash`
  - check `net._http_response` for non-200 responses from the purge job
- **Edge functions:** **Functions → Logs**. `purge-trash` logs the purge and orphan counts and any storage errors. `export-report` logs render errors. `phone-login` logs lookup errors; repeated 429s point to a brute-force attempt (`select key, count(*) from private.login_attempts where not success group by 1 order by 2 desc;`).
- **Vercel:** use the deployment logs, and turn on Speed Insights or Analytics if you want them.
- **Android:** Play Console pre-launch reports and Android vitals. Optionally add Sentry (`sentry-expo`) for crash reporting.
- **Uptime:** an external ping (for example, UptimeRobot) on the web URL and on `https://<ref>.supabase.co/auth/v1/health` (with the apikey header).

---

## 8. Go-live checklist

- [ ] Supabase project created in **Mumbai**, on the Pro plan, with PITR enabled.
- [ ] `supabase db push` applied all migrations, and Advisors show no security errors.
- [ ] Edge functions deployed. Smoke tests: export an XLSX and a PDF from the web, sign in with a mobile number, and get 401 from `purge-trash` with the anon key.
- [ ] Vault secrets `project_url` and `service_role_key` created, and the first `purge-trash` cron run returned 200.
- [ ] Auth settings applied: Site URL, redirect URLs, custom SMTP, branded templates, email confirmation on, password policy, sign-ups disabled.
- [ ] The advocate's user created (invite or admin API; sign-ups disabled), phone set in E.164 (Settings → Mobile number), and thresholds reviewed in Settings.
- [ ] **No seed or demo users in production** (`advocate@example.com` / `other@example.com` absent).
- [ ] Web deployed on the custom domain over HTTPS, with env vars set and no service key present.
- [ ] Android production build signed (keystore backed up) and installed on the advocate's phone. Login, the scanner and the upload queue tested.
- [ ] Backup job and storage sync configured, and the first restore test scheduled.
- [ ] 2FA on all dashboard accounts, and DPAs accepted.
- [ ] Privacy notice and retention policy written down, and the incident-response contact list prepared.
