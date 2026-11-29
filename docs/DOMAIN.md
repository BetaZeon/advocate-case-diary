# Domain Model

This is the business model behind the system. Rules live in three places that are kept in sync:

- `packages/shared/src/transitions.ts` holds the guards, effects and queue predicates. The UIs use it to decide which buttons to show.
- `supabase/migrations/20261129000005_functions.sql` holds the RPCs that **enforce** the rules in one transaction each. They raise `INVALID_TRANSITION: …` and similar errors.
- `supabase/migrations/20261129000004_views.sql` holds the queue views and the ageing calculation.

The pgTAP suite (`supabase/tests/03_transitions.test.sql`) checks every allowed and every blocked transition.

---

## 1. Entities

| Entity | Notes |
| --- | --- |
| `profiles` | One per auth user. `phone` (E.164) enables mobile-number login |
| `companies` | Insurance companies that appoint the advocate. The name is unique per owner (case-insensitive). A company is `active` or `inactive`, and an inactive company can't receive new cases (`COMPANY_INACTIVE`). Delete is blocked while it has cases |
| `cases` | `case_code` is `CMS-YYYY-NNNNN`, from a DB sequence. Holds `lifecycle`, close and archive reasons, and timestamps |
| `vakalatnama_tracking`, `jawabdawa_tracking`, `registration_tracking` | 1:1 with `cases`. Each has its status and the timestamp of every step, plus optional courier name and reference number |
| `document_categories` | 12 system categories plus the user's custom categories |
| `case_documents` | Files in the private `case-documents` bucket (`<owner>/<case>/<uuid>-<name>`). Soft delete uses `deleted_at` |
| `case_activity` | The audit trail. Every RPC and document action writes one row |
| `notifications` | In-app notifications for events and overdue items, de-duplicated per day |
| `app_settings` | Per-user overdue thresholds |

Every table has `owner_id` (default `auth.uid()`), and RLS restricts every row to `owner_id = auth.uid()`.

## 2. State machine

### 2.1 Case lifecycle

| From | Action (RPC) | Guard | To | Side effects |
| --- | --- | --- | --- | --- |
| (new) | `create_case` with needs_registration = false | none | `allocated` | tracking rows created; vakalatnama `pending_receipt`, jawabdawa `pending_preparation`, registration `not_sent` |
| (new) | `create_case` with needs_registration = true | none | `registration_pending` | registration `sent` (sent_at = now) |
| `allocated` | `send_for_registration` | registration `not_sent` or `transferred` | `registration_pending` | registration `sent`, sent_at |
| `registration_pending` | `transfer_to_allocated` (**confirm**) | registration `received_awaiting_decision` | `allocated` | registration `transferred`, decided_at. The Vakalatnama and Jawabdawa queues start now |
| `registration_pending` | `assign_to_other_advocate` (**confirm**; **reason required**, BRD §9 Option B) | registration `received_awaiting_decision` | `archived` | registration `assigned_to_other`, archive_reason `assigned_to_other_advocate`, previous_lifecycle `registration_pending` |
| `allocated` | `close_case` (**confirm**; reason: disposed, settled, withdrawn or other) | none | `closed` | previous_lifecycle, close_reason, closed_at |
| `allocated`, `registration_pending` or `closed` | `archive_case` (**confirm**; reason: assigned_to_other_advocate, no_longer_required or other) | none | `archived` | previous_lifecycle, archive_reason, archived_at |
| `archived` or `closed` | `restore_case` (**confirm**) | none | `previous_lifecycle` (default `allocated`). If registration was `assigned_to_other`, the case goes back to `registration_pending` with registration `received_awaiting_decision` | reasons cleared, activity logged |

### 2.2 Vakalatnama

| From | Action | Guard | To |
| --- | --- | --- | --- |
| `pending_receipt` | `mark_vakalatnama_received` (date, optional courier name and reference) | lifecycle `allocated` | `received` |

### 2.3 Jawabdawa (one stage field)

| From | Action | Guard | To |
| --- | --- | --- | --- |
| `pending_preparation` | `mark_jawabdawa_prepared`, **or** uploading a document in the *Jawabdawa – Draft* category | lifecycle `allocated` | `prepared` |
| `pending_preparation` or `prepared` | `mark_jawabdawa_sent` (date, courier) | lifecycle `allocated` | `sent_to_company` (prepared_at is back-filled if it was empty) |
| `sent_to_company` | `mark_jawabdawa_received` (date, courier) | lifecycle `allocated` | `signed_received` |

### 2.4 Registration

| From | Action | To |
| --- | --- | --- |
| `not_sent` or `transferred` | `send_for_registration` | `sent` |
| `sent` | `mark_registration_received` | `received_awaiting_decision` |
| `received_awaiting_decision` | `transfer_to_allocated` | `transferred` |
| `received_awaiting_decision` | `assign_to_other_advocate` | `assigned_to_other` |

Action dates (`p_at`) default to *now*. They can be back-dated, but not set more than a day in the future (`VALIDATION`).
Every action writes a `case_activity` row, and most also write a `notification`.

## 3. Queue membership

A case appears in a queue when **all** of the conditions in its row hold. These are the `QUEUES` predicates in `transitions.ts` and the `v_*` views.

| Queue (view) | lifecycle | Tracking condition | Ageing measured from | Threshold setting (default) |
| --- | --- | --- | --- | --- |
| My Allocated Cases (`v_my_allocated`) | `allocated` | none | (no ageing) | n/a |
| Vakalatnama Pending (`v_vakalatnama_pending`) | `allocated` | vakalatnama `pending_receipt` | `appointment_date`; after a registration transfer, the later of `appointment_date` and the transfer date (see below) | `vakalatnama_days` (15) |
| Jawabdawa To Be Sent (`v_jawabdawa_to_send`) | `allocated` | stage `pending_preparation` or `prepared` | same as Vakalatnama Pending | `jawabdawa_sent_days` (10) |
| Jawabdawa Pending (`v_jawabdawa_pending`) | `allocated` | stage `sent_to_company` | jawabdawa `sent_at` | `jawabdawa_sent_days` (10) |
| Registration Pending (`v_registration_pending`) | `registration_pending` | none (`sent` or `received_awaiting_decision`) | registration `sent_at` | `registration_days` (30) |
| Archived / Closed (`v_archived`) | `archived` or `closed` | none | (no ageing) | n/a |

Some consequences of these rules:

- A case in registration is **not** in the Vakalatnama or Jawabdawa queues. Those queues start when the case is transferred to Allocated.
- A new non-registration case appears in *Vakalatnama Pending* **and** *Jawabdawa To Be Sent* at the same time.
- *Jawabdawa Pending* holds only cases already sent to the company, so it never contains cases that are still being drafted.

### Days pending and overdue

- `days_pending = today_ist − reference_date` (whole days). The reference date is in the table above.
- All dates are **IST calendar dates**: `private.today_ist()` = `(now() at time zone 'Asia/Kolkata')::date`, and timestamps are
  converted with `(ts at time zone 'Asia/Kolkata')::date`. (The database runs in UTC, so plain `current_date` would be a day
  behind between 00:00 and 05:30 IST.) The same applies to the `search_cases` *created* date filters, the overdue job's dedupe
  date and the year in `case_code`.
- **After a registration transfer** (`registration_status = 'transferred'`), Vakalatnama Pending and Jawabdawa To Be Sent age from
  `greatest(appointment_date, IST date of registration_tracking.decided_at)`. The Vakalatnama/Jawabdawa work only starts once the
  case is transferred, so a case that spent 40 days in registration starts at 0 days instead of being instantly overdue.
- `is_overdue = days_pending > threshold`, where the threshold comes from the owner's `app_settings` (or the defaults 15/10/30).
- Every day at 00:30 UTC (06:00 IST), `generate_overdue_notifications()` (pg_cron) inserts an `overdue_vakalatnama`, `overdue_jawabdawa`
  or `overdue_registration` notification for each overdue case. A dedupe key per case, type and day makes the job idempotent.
- The dashboard's *overdue* count and list, the queue reports, the **Ageing report** (whose *Pending Since* is
  `today_ist − days_pending`) and the overdue notification job all read `days_pending` / `is_overdue` from the same views, so
  they always agree.

## 4. Reports

`get_report(p_report, p_from, p_to, p_company_id)` returns `{ title, generated_at, filters, columns[], rows[] }`. It is security
invoker, so RLS applies. The web portal and app preview it, and the `export-report` edge function renders it as XLSX or PDF.
The date filters apply to `appointment_date`, and the company filter applies to the case's company.

**Base columns** are: Case ID, Case Number, Case Title, Claimant, Company, Appointment Date.

| Report key | Title | Rows | Columns |
| --- | --- | --- | --- |
| `total_cases` | Total Cases | every case, including closed and archived | base columns + Appointment Ref, Claim No., Vehicle Reg., Status, Vakalatnama, Jawabdawa, Registration, Created On |
| `company_wise` | Company-wise Cases | one row per company (including companies with 0 cases) | Company, Company Status, Total, Allocated, Registration Pending, Closed, Archived |
| `vakalatnama_pending` | Vakalatnama Pending | `v_vakalatnama_pending` | base columns + Days Pending, Overdue |
| `jawabdawa_to_send` | Jawabdawa To Be Sent | `v_jawabdawa_to_send` | base columns + Jawabdawa Stage, Days Pending, Overdue |
| `jawabdawa_pending` | Jawabdawa Pending | `v_jawabdawa_pending` | base columns + Sent to Company On, Days Pending, Overdue |
| `registration_pending` | Registration Pending | `v_registration_pending` | base columns + Registration Status, Sent for Registration On, Days Pending, Overdue |
| `archived_cases` | Archived / Closed Cases | lifecycle `archived` or `closed` | base columns + Status, Reason, Closed/Archived On, Note |
| `month_wise_allocation` | Month-wise Case Allocation | one row per appointment month | Month, Cases Allocated, Allocated, Registration Pending, Closed, Archived |
| `ageing` | Ageing (Overdue) Report | only **overdue** rows from the four ageing queues | Queue + base columns + Pending Since, Days Pending, Threshold |

Export details:

- **XLSX** files have a title row, a filter and generated-at row, a styled header with frozen panes and an autofilter, real date cells (`dd-mmm-yyyy`) and numeric cells.
- **PDF** files are A4 landscape with the header repeated on every page, striped rows, "Page x of y" and a "No records" row when empty.
- The PDF uses Helvetica (WinAnsi encoding), so Devanagari text prints as `?`. Use XLSX for Hindi names.
- File names follow the pattern `<report>-<yyyy-mm-dd>.<xlsx|pdf>`, with the date in IST.

## 5. Documents

- There are 12 system categories: Appointment Letter, Vakalatnama, Jawabdawa – Draft, Jawabdawa – Signed, FIR, Charge Sheet, Insurance Policy,
  Claim Form, Medical Documents, Investigation Report, Court Orders and Other Documents. Users can add custom categories.
- Allowed types are PDF, JPG/PNG, DOC/DOCX and XLS/XLSX, up to **25 MB** per file. The bucket enforces both rules.
- The mobile scanner captures several pages, merges them into one PDF on the device, and queues it for upload. The queue retries when the device comes back online.
- **Soft delete:** a deleted file sits in the trash for **30 days** and can be restored. Every day at 01:00 UTC (06:30 IST), pg_cron calls the `purge-trash`
  edge function. That function deletes expired rows (`purge_expired_documents()`) and their storage objects.

## 6. BRD-gap resolutions

These decisions fill the gaps and contradictions found in BRD v2.0 (see `BRD_Analysis.html`). The client accepted the recommended option for each.

| # | BRD gap | Resolution |
| --- | --- | --- |
| 1 | The Jawabdawa status model contradicts itself (§7.2 vs §15) | One `jawabdawa_stage`: `pending_preparation → prepared → sent_to_company → signed_received`, with a timestamp per step. *Prepared* is set by an explicit action or automatically on a *Jawabdawa – Draft* upload |
| 2 | "Jawabdawa Pending" included cases never sent | *To Be Sent* = `pending_preparation` or `prepared`. *Pending* = `sent_to_company` only |
| 3 | Lifecycle statuses had no transitions (Draft, Active, Closed undefined) | Lifecycle is `allocated / registration_pending / closed / archived`. **Close Case** takes a reason (disposed, settled, withdrawn or other). **Archive** requires a reason |
| 4 | The registration flow conflicted with the default queues | "Needs registration?" is asked at creation. A case in registration is out of the Vakalatnama and Jawabdawa queues until it is transferred |
| 5 | No reminders or ageing | Every queue has *days pending*. Thresholds are configurable (15/10/30 days). A daily overdue notification job and an **Ageing report** were added |
| 6 | Mandatory fields and duplicates were undefined | Company, Appointment Date, Case Title and Claimant Name are mandatory. A duplicate is the same company with the same Appointment Ref No. or Claim No. This is a soft block that the user can override, both on create and when an edit changes the company, Appointment Ref No. or Claim No. (`update_case` raises `DUPLICATE: <case codes>` unless `p_allow_duplicate`) |
| 7 | Case numbering (open decision 7) | Internal `CMS-YYYY-NNNNN` from a DB sequence. The court case number is optional |
| 8 | Max upload size (open decision 2) | 25 MB per file |
| 9 | Retention and backup (open decision 3) | Case data is kept indefinitely. Trash is kept 30 days and then purged automatically. Daily backups, PITR recommended and a quarterly restore test (see DEPLOYMENT.md) |
| 10 | Can archived cases be restored? (open decision 4) | Yes. A case returns to its previous lifecycle, with a confirmation and a history entry |
| 11 | Mandatory Jawabdawa dates (open decision 5) | Dates are captured automatically when an action is taken. They can be back-dated but not set in the future |
| 12 | Confirm the registration transfer? (open decision 6) | Yes. Transfer, assign-to-other, archive, close and restore all ask for confirmation (`CONFIRM_ACTIONS`) |
| 13 | Courier details | Optional manual courier name and AWB/reference number for Vakalatnama receipt and Jawabdawa sent/received. There is no courier integration |
| 14 | Draft vs signed Jawabdawa documents | Separate *Jawabdawa – Draft* and *Jawabdawa – Signed* categories |
| 15 | Offline use on Android | The app needs a connection to browse. Scans and picked files go into a persistent upload queue that retries when the device is back online |
| 16 | Inactive companies | They can't be chosen for new cases. Their existing cases are unaffected |
| 17 | Mobile-number login without SMS | Password-based login with a mobile number, through the `phone-login` edge function. SMS OTP is out of scope |
| 18 | Cloud provider (open decision 1) | Supabase (Postgres, Auth, Storage, Edge Functions) in the Mumbai `ap-south-1` region |
| 19 | Security for sensitive data | RLS on every table, a private bucket, and a DPDP Act 2023 checklist. App-level 2FA is listed as a future enhancement |
