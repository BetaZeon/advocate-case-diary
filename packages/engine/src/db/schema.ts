/**
 * SQLite schema mirroring supabase/migrations (tables, enums as CHECK constraints, FKs, uniqueness).
 * Conventions: TEXT uuid ids, ISO-8601 UTC timestamps (`Date#toISOString()`), YYYY-MM-DD dates, JSON text metadata.
 * `updated_at` is maintained by the engine (no triggers: the engine clock is injectable).
 */
import {
  ACTIVITY_EVENT,
  EMAIL_TEMPLATE_PURPOSES,
  ARCHIVE_REASON,
  CASE_LIFECYCLE,
  CLOSE_REASON,
  COMPANY_STATUS,
  DEFAULT_REMINDER_THRESHOLDS,
  JAWABDAWA_STAGE,
  LOCAL_OWNER_ID,
  NOTIFICATION_TYPE,
  REGISTRATION_STATUS,
  SYSTEM_DOCUMENT_CATEGORIES,
  VAKALATNAMA_STATUS,
} from '@cms/shared';
import type { SqlDriver } from '../types';
import { randomUuid } from '../core/util';

export const SCHEMA_VERSION = 3;

const inList = (values: readonly string[]) => values.map((v) => `'${v}'`).join(', ');

/** Deterministic ids for the seeded system categories (stable across devices and backups). */
export function systemCategoryId(index: number): string {
  return `00000000-0000-4000-8001-${String(index + 1).padStart(12, '0')}`;
}

export const SCHEMA_V1 = `
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS profiles (
  id          TEXT PRIMARY KEY,
  full_name   TEXT,
  email       TEXT,
  phone       TEXT CHECK (phone IS NULL OR phone GLOB '+[1-9]*'),
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_settings (
  owner_id             TEXT PRIMARY KEY REFERENCES profiles (id) ON DELETE CASCADE,
  vakalatnama_days     INTEGER NOT NULL DEFAULT 15 CHECK (vakalatnama_days BETWEEN 1 AND 365),
  jawabdawa_sent_days  INTEGER NOT NULL DEFAULT 10 CHECK (jawabdawa_sent_days BETWEEN 1 AND 365),
  registration_days    INTEGER NOT NULL DEFAULT 30 CHECK (registration_days BETWEEN 1 AND 365),
  updated_at           TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS companies (
  id              TEXT PRIMARY KEY,
  owner_id        TEXT NOT NULL,
  name            TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 200),
  address         TEXT,
  contact_person  TEXT,
  contact_number  TEXT,
  email           TEXT,
  office_address  TEXT,
  remarks         TEXT,
  status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN (${inList(COMPANY_STATUS)})),
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS companies_name_uniq ON companies (lower(trim(name)));

CREATE TABLE IF NOT EXISTS case_code_counters (
  year        INTEGER PRIMARY KEY,
  last_value  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS cases (
  id                   TEXT PRIMARY KEY,
  owner_id             TEXT NOT NULL,
  case_code            TEXT NOT NULL UNIQUE CHECK (case_code GLOB 'CMS-[0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9][0-9]*'),
  company_id           TEXT NOT NULL REFERENCES companies (id) ON DELETE RESTRICT,
  appointment_ref_no   TEXT,
  appointment_date     TEXT NOT NULL,
  case_number          TEXT,
  case_type            TEXT,
  case_title           TEXT NOT NULL,
  court_name           TEXT,
  district             TEXT,
  state                TEXT,
  claimant_name        TEXT NOT NULL,
  opposite_party_name  TEXT,
  insurance_company    TEXT,
  policy_number        TEXT,
  claim_number         TEXT,
  accident_date        TEXT,
  vehicle_reg_no       TEXT,
  claim_amount         REAL CHECK (claim_amount IS NULL OR claim_amount >= 0),
  description          TEXT,
  remarks              TEXT,
  lifecycle            TEXT NOT NULL DEFAULT 'allocated' CHECK (lifecycle IN (${inList(CASE_LIFECYCLE)})),
  previous_lifecycle   TEXT CHECK (previous_lifecycle IS NULL OR previous_lifecycle IN (${inList(CASE_LIFECYCLE)})),
  close_reason         TEXT CHECK (close_reason IS NULL OR close_reason IN (${inList(CLOSE_REASON)})),
  archive_reason       TEXT CHECK (archive_reason IS NULL OR archive_reason IN (${inList(ARCHIVE_REASON)})),
  status_note          TEXT,
  closed_at            TEXT,
  archived_at          TEXT,
  created_at           TEXT NOT NULL,
  updated_at           TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS cases_lifecycle_idx ON cases (lifecycle);
CREATE INDEX IF NOT EXISTS cases_company_idx ON cases (company_id);
CREATE INDEX IF NOT EXISTS cases_appointment_date_idx ON cases (appointment_date);
CREATE INDEX IF NOT EXISTS cases_created_at_idx ON cases (created_at DESC);
CREATE INDEX IF NOT EXISTS cases_dup_ref_idx ON cases (company_id, lower(trim(appointment_ref_no))) WHERE appointment_ref_no IS NOT NULL;
CREATE INDEX IF NOT EXISTS cases_dup_claim_idx ON cases (company_id, lower(trim(claim_number))) WHERE claim_number IS NOT NULL;

CREATE TABLE IF NOT EXISTS vakalatnama_tracking (
  case_id       TEXT PRIMARY KEY REFERENCES cases (id) ON DELETE CASCADE,
  owner_id      TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'pending_receipt' CHECK (status IN (${inList(VAKALATNAMA_STATUS)})),
  received_at   TEXT,
  courier_name  TEXT,
  courier_ref   TEXT,
  remarks       TEXT,
  updated_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS jawabdawa_tracking (
  case_id                TEXT PRIMARY KEY REFERENCES cases (id) ON DELETE CASCADE,
  owner_id               TEXT NOT NULL,
  stage                  TEXT NOT NULL DEFAULT 'pending_preparation' CHECK (stage IN (${inList(JAWABDAWA_STAGE)})),
  prepared_at            TEXT,
  sent_at                TEXT,
  received_at            TEXT,
  sent_courier_name      TEXT,
  sent_courier_ref       TEXT,
  received_courier_name  TEXT,
  received_courier_ref   TEXT,
  remarks                TEXT,
  updated_at             TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS registration_tracking (
  case_id        TEXT PRIMARY KEY REFERENCES cases (id) ON DELETE CASCADE,
  owner_id       TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'not_sent' CHECK (status IN (${inList(REGISTRATION_STATUS)})),
  sent_at        TEXT,
  received_at    TEXT,
  decided_at     TEXT,
  decision_note  TEXT,
  remarks        TEXT,
  updated_at     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS document_categories (
  id          TEXT PRIMARY KEY,
  owner_id    TEXT,
  code        TEXT UNIQUE,
  name        TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 100),
  sort_order  INTEGER NOT NULL DEFAULT 100,
  created_at  TEXT NOT NULL,
  CHECK (code IS NULL OR owner_id IS NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS document_categories_name_uniq ON document_categories (lower(trim(name)));

CREATE TABLE IF NOT EXISTS case_documents (
  id            TEXT PRIMARY KEY,
  owner_id      TEXT NOT NULL,
  case_id       TEXT NOT NULL REFERENCES cases (id) ON DELETE CASCADE,
  category_id   TEXT NOT NULL REFERENCES document_categories (id) ON DELETE RESTRICT,
  file_name     TEXT NOT NULL CHECK (length(trim(file_name)) BETWEEN 1 AND 255),
  storage_path  TEXT NOT NULL UNIQUE,
  mime_type     TEXT NOT NULL,
  size_bytes    INTEGER NOT NULL CHECK (size_bytes >= 0),
  uploaded_at   TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  deleted_at    TEXT
);
CREATE INDEX IF NOT EXISTS case_documents_case_idx ON case_documents (case_id);
CREATE INDEX IF NOT EXISTS case_documents_uploaded_idx ON case_documents (uploaded_at DESC);
CREATE INDEX IF NOT EXISTS case_documents_deleted_idx ON case_documents (deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS case_documents_category_idx ON case_documents (category_id);

CREATE TABLE IF NOT EXISTS case_activity (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id     TEXT NOT NULL,
  case_id      TEXT NOT NULL REFERENCES cases (id) ON DELETE CASCADE,
  event_type   TEXT NOT NULL CHECK (event_type IN (${inList(ACTIVITY_EVENT)})),
  description  TEXT NOT NULL,
  metadata     TEXT NOT NULL DEFAULT '{}',
  occurred_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS case_activity_case_idx ON case_activity (case_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS notifications (
  id          TEXT PRIMARY KEY,
  owner_id    TEXT NOT NULL,
  case_id     TEXT REFERENCES cases (id) ON DELETE CASCADE,
  type        TEXT NOT NULL CHECK (type IN (${inList(NOTIFICATION_TYPE)})),
  title       TEXT NOT NULL,
  body        TEXT,
  dedupe_key  TEXT UNIQUE,
  read_at     TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS notifications_created_idx ON notifications (created_at DESC);
CREATE INDEX IF NOT EXISTS notifications_unread_idx ON notifications (read_at) WHERE read_at IS NULL;
CREATE INDEX IF NOT EXISTS notifications_case_idx ON notifications (case_id);

CREATE TABLE IF NOT EXISTS paired_devices (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  token_hash    TEXT NOT NULL UNIQUE,
  paired_at     TEXT NOT NULL,
  last_seen_at  TEXT NOT NULL,
  last_ip       TEXT,
  revoked_at    TEXT
);
`;

/** v2: "Remember this laptop" (trusted web-portal tokens that lock instead of expiring; see pairing/store.ts). */
export const PAIRED_DEVICES_V2_COLUMNS: readonly { name: string; ddl: string }[] = [
  { name: 'trusted_until', ddl: 'trusted_until TEXT' },
  { name: 'locked_at', ddl: 'locked_at TEXT' },
  { name: 'unlock_failures', ddl: 'unlock_failures INTEGER NOT NULL DEFAULT 0' },
];

/** Idempotent ALTER TABLE ADD COLUMN for paired_devices (also used by the pairing store on older databases). */
export function addPairedDeviceColumns(db: SqlDriver): void {
  const have = new Set(db.all<{ name: string }>('PRAGMA table_info(paired_devices)').map((c) => c.name));
  if (have.size === 0) return; // table not created yet
  for (const c of PAIRED_DEVICES_V2_COLUMNS) if (!have.has(c.name)) db.exec(`ALTER TABLE paired_devices ADD COLUMN ${c.ddl}`);
}

/** v3: email reminders (contacts + templates). */
export const SCHEMA_V3 = `
CREATE TABLE IF NOT EXISTS email_contacts (
  id             TEXT PRIMARY KEY,
  owner_id       TEXT NOT NULL,
  company_id     TEXT REFERENCES companies (id) ON DELETE CASCADE,
  name           TEXT,
  email          TEXT NOT NULL CHECK (length(email) BETWEEN 3 AND 254),
  designation    TEXT,
  default_field  TEXT CHECK (default_field IS NULL OR default_field IN ('to', 'cc', 'bcc')),
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS email_contacts_scope_email_uniq ON email_contacts (coalesce(company_id, ''), lower(email));
CREATE INDEX IF NOT EXISTS email_contacts_company_idx ON email_contacts (company_id);

CREATE TABLE IF NOT EXISTS email_templates (
  id          TEXT PRIMARY KEY,
  owner_id    TEXT NOT NULL,
  name        TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 100),
  purpose     TEXT NOT NULL CHECK (purpose IN (${inList(EMAIL_TEMPLATE_PURPOSES)})),
  subject     TEXT NOT NULL,
  body        TEXT NOT NULL,
  is_default  INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS email_templates_purpose_idx ON email_templates (purpose);
`;

/** Fixed id of the seeded default reminder template. */
export const DEFAULT_EMAIL_TEMPLATE_ID = '00000000-0000-4000-8002-000000000001';
export const DEFAULT_JAWABDAWA_TEMPLATE = {
  name: 'Signed WS reminder',
  purpose: 'jawabdawa_pending',
  subject: 'Reminder: signed Written Statement pending \u2013 {company_name} \u2013 {case_count} case(s) [Ref {reference}]',
  body:
    'Dear Sir/Madam,\n\nThe Written Statements (Jawabdawa) in the following MACT case(s) were sent to you for signature. ' +
    'The signed copies have not been received yet:\n\n{cases_table}\n\n' +
    'Kindly return the signed Written Statement(s) at the earliest so that they can be filed before the Tribunal in time. ' +
    'The drafts sent earlier are attached for ready reference.\n\nPlease keep the reference {reference} in your reply.\n\n' +
    'Regards,\n{advocate_name}\n{advocate_phone}',
} as const;

/** case_activity DDL (named table) with the CHECK listing every current ACTIVITY_EVENT. */
function caseActivityDdl(table: string): string {
  return `CREATE TABLE ${table} (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id     TEXT NOT NULL,
  case_id      TEXT NOT NULL REFERENCES cases (id) ON DELETE CASCADE,
  event_type   TEXT NOT NULL CHECK (event_type IN (${inList(ACTIVITY_EVENT)})),
  description  TEXT NOT NULL,
  metadata     TEXT NOT NULL DEFAULT '{}',
  occurred_at  TEXT NOT NULL
)`;
}

/**
 * SQLite cannot ALTER a CHECK: when case_activity's CHECK misses an ACTIVITY_EVENT value, rebuild the table (copy rows
 * with their ids, drop, rename, recreate the index). case_activity is only a child table (nothing references it), so
 * this is safe with foreign_keys ON and inside the migration transaction.
 */
export function rebuildCaseActivityIfNeeded(db: SqlDriver): boolean {
  const row = db.get<{ sql: string }>(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'case_activity'`);
  if (!row) return false;
  if (ACTIVITY_EVENT.every((e) => row.sql.includes(`'${e}'`))) return false;
  db.exec(`DROP TABLE IF EXISTS case_activity_v3`);
  db.exec(caseActivityDdl('case_activity_v3'));
  db.exec(
    `INSERT INTO case_activity_v3 (id, owner_id, case_id, event_type, description, metadata, occurred_at)
     SELECT id, owner_id, case_id, event_type, description, metadata, occurred_at FROM case_activity`,
  );
  db.exec(`DROP TABLE case_activity`);
  db.exec(`ALTER TABLE case_activity_v3 RENAME TO case_activity`);
  db.exec(`CREATE INDEX IF NOT EXISTS case_activity_case_idx ON case_activity (case_id, occurred_at DESC)`);
  return true;
}

/** v3 data step: tables, default template, companies.email → email_contacts ('to'). Idempotent. */
function migrateV3(db: SqlDriver, now: string, uuid: () => string): void {
  db.exec(SCHEMA_V3);
  rebuildCaseActivityIfNeeded(db);
  const t = DEFAULT_JAWABDAWA_TEMPLATE;
  const has = db.get<{ n: number }>(`SELECT count(*) AS n FROM email_templates WHERE purpose = ?`, [t.purpose])?.n ?? 0;
  if (has === 0) {
    db.run(
      `INSERT OR IGNORE INTO email_templates (id, owner_id, name, purpose, subject, body, is_default, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      [DEFAULT_EMAIL_TEMPLATE_ID, LOCAL_OWNER_ID, t.name, t.purpose, t.subject, t.body, now, now],
    );
  }
  const hasCompanies = db.get(`SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'companies'`);
  const companies = !hasCompanies ? [] : db.all<{ id: string; owner_id: string; email: string | null; contact_person: string | null }>(
    `SELECT id, owner_id, email, contact_person FROM companies WHERE email IS NOT NULL AND trim(email) <> ''`,
  );
  for (const c of companies) {
    // companies.email is free text: it may hold several addresses separated by , ; or spaces.
    const emails = (c.email ?? '')
      .split(/[\s,;]+/)
      .map((e) => e.trim().toLowerCase())
      .filter((e) => EMAIL_RE.test(e));
    const name = c.contact_person && c.contact_person.trim() !== '' ? c.contact_person.trim() : null;
    emails.forEach((email, i) => {
      db.run(
        `INSERT OR IGNORE INTO email_contacts (id, owner_id, company_id, name, email, designation, default_field, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, NULL, 'to', ?, ?)`,
        [uuid(), c.owner_id || LOCAL_OWNER_ID, c.id, i === 0 ? name : null, email, now, now],
      );
    });
  }
}

/** Email address check used by the engine (pragmatic: local@domain.tld, no spaces). */
export const EMAIL_RE = /^[^\s@,;<>()"]+@[^\s@,;<>()"]+\.[^\s@,;<>()".]{2,}$/;

function pragma(db: SqlDriver, sql: string): void {
  try {
    db.exec(sql);
  } catch {
    /* unsupported on this driver / in-memory db */
  }
}

/** Creates or upgrades the schema (idempotent, tracked with PRAGMA user_version) and seeds the default rows. */
export function migrate(db: SqlDriver, opts: { now?: () => Date; uuid?: () => string } = {}): void {
  pragma(db, 'PRAGMA foreign_keys = ON');
  const row = db.get<{ user_version: number }>('PRAGMA user_version');
  const version = Number(row?.user_version ?? 0);
  if (version === 0) pragma(db, 'PRAGMA journal_mode = WAL');
  if (version >= SCHEMA_VERSION) return;
  const now = (opts.now?.() ?? new Date()).toISOString();

  db.transaction(() => {
    if (version < 1) {
      db.exec(SCHEMA_V1);
      db.run(`INSERT OR IGNORE INTO meta (key, value) VALUES ('change_version', '0')`);
      db.run(`INSERT OR IGNORE INTO profiles (id, full_name, email, phone, created_at) VALUES (?, NULL, NULL, NULL, ?)`, [
        LOCAL_OWNER_ID,
        now,
      ]);
      db.run(
        `INSERT OR IGNORE INTO app_settings (owner_id, vakalatnama_days, jawabdawa_sent_days, registration_days, updated_at)
         VALUES (?, ?, ?, ?, ?)`,
        [
          LOCAL_OWNER_ID,
          DEFAULT_REMINDER_THRESHOLDS.vakalatnama_days,
          DEFAULT_REMINDER_THRESHOLDS.jawabdawa_sent_days,
          DEFAULT_REMINDER_THRESHOLDS.registration_days,
          now,
        ],
      );
      SYSTEM_DOCUMENT_CATEGORIES.forEach((c, i) => {
        db.run(
          `INSERT OR IGNORE INTO document_categories (id, owner_id, code, name, sort_order, created_at) VALUES (?, NULL, ?, ?, ?, ?)`,
          [systemCategoryId(i), c.code, c.name, i + 1, now],
        );
      });
    }
    if (version < 2) addPairedDeviceColumns(db);
    if (version < 3) migrateV3(db, now, opts.uuid ?? randomUuid);
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  });
}
