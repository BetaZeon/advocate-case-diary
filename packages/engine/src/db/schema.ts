/**
 * SQLite schema mirroring supabase/migrations (tables, enums as CHECK constraints, FKs, uniqueness).
 * Conventions: TEXT uuid ids, ISO-8601 UTC timestamps (`Date#toISOString()`), YYYY-MM-DD dates, JSON text metadata.
 * `updated_at` is maintained by the engine (no triggers: the engine clock is injectable).
 */
import {
  ACTIVITY_EVENT,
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

export const SCHEMA_VERSION = 2;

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

function pragma(db: SqlDriver, sql: string): void {
  try {
    db.exec(sql);
  } catch {
    /* unsupported on this driver / in-memory db */
  }
}

/** Creates or upgrades the schema (idempotent, tracked with PRAGMA user_version) and seeds the default rows. */
export function migrate(db: SqlDriver, opts: { now?: () => Date } = {}): void {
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
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  });
}
