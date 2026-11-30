/**
 * ENGINE CONTRACT (phone-server edition).
 *
 * The phone is the backend: `@cms/engine` keeps all data in SQLite on the phone and implements every method below.
 * - The mobile UI calls the engine in-process (`createLocalClient` in @cms/api).
 * - The web portal (served by the phone over Wi-Fi/hotspot) calls the same methods over HTTP
 *   (`POST /api/call/<method>`, see PHONE_HTTP below and docs/PHONE_SERVER.md).
 *
 * Method names and argument keys reuse the old Supabase RPC names (`RpcContract` in ./contract) so behaviour, error
 * codes and messages stay identical. Errors are thrown as `EngineError` with a code from `ENGINE_ERROR_CODES`.
 */
import type {
  AppNotification,
  AppSettings,
  CaseActivity,
  CaseDocument,
  CaseListItem,
  CaseRow,
  Company,
  DocumentCategory,
  JawabdawaTracking,
  Profile,
  RegistrationTracking,
  RpcContract,
  VakalatnamaTracking,
} from './contract';
import type { CompanyStatus } from './enums';
import type { CaseFilters, CompanyInput } from './schemas';
import type { QueueKey } from './transitions';

type UUID = string;
type Timestamp = string;

/** Single local user. Every row's owner_id is this constant (types keep owner_id for compatibility). */
export const LOCAL_OWNER_ID = '00000000-0000-4000-8000-000000000001';

export interface Paged<T> {
  rows: T[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

export type QueueName = QueueKey | 'all';

export type CaseDetail = CaseRow & {
  company: Company;
  vakalatnama: VakalatnamaTracking;
  jawabdawa: JawabdawaTracking;
  registration: RegistrationTracking;
};

export type CaseDocumentWithCategory = CaseDocument & {
  category: Pick<DocumentCategory, 'id' | 'name' | 'code'> | null;
};

export interface PairedDevice {
  id: UUID;
  name: string; // browser/user-agent summary or the name typed at pairing
  paired_at: Timestamp;
  last_seen_at: Timestamp;
  last_ip: string | null;
  /** "Remember this laptop": the token lives until this time (30 days from pairing) and locks, instead of expiring,
   *  after the idle timeout; the app PIN unlocks it. null = ordinary token (expires after the idle timeout). */
  trusted_until?: Timestamp | null;
}

export interface DailyJobsResult {
  overdue_created: number;
  documents_purged: number;
  orphans_removed?: number;
  storage_errors?: number;
}

type RpcMethods = Omit<RpcContract, 'set_profile_phone' | 'register_document'>;

/** Every engine method: args object → return value. All are async on the engine object. */
export interface EngineContract extends RpcMethods {
  // ---- cases (reads)
  list_queue: {
    args: {
      queue: QueueName;
      page?: number; // 1-based, default 1
      page_size?: number; // default 25, max 200
      sort?: { column: keyof CaseListItem; ascending?: boolean }; // default last_updated_at desc, tie-break id asc
      filters?: CaseFilters; // same semantics as v_* views + filters in packages/api listQueue (created_* are IST dates)
      search?: string; // case-insensitive substring over code, number, title, claimant, opposite party, company, ref no, claim no, vehicle
    };
    returns: Paged<CaseListItem>;
  };
  get_case: { args: { id: UUID }; returns: CaseDetail }; // NOT_FOUND
  get_activity: { args: { case_id: UUID; limit?: number }; returns: CaseActivity[] }; // newest first, limit default 500 max 1000

  // ---- companies
  list_companies: { args: { status?: CompanyStatus; search?: string }; returns: Company[] }; // by name
  get_company: { args: { id: UUID }; returns: Company };
  create_company: { args: { input: CompanyInput }; returns: Company }; // DUPLICATE 'A company with this name already exists.' (case-insensitive)
  update_company: { args: { id: UUID; patch: Partial<CompanyInput> }; returns: Company };
  delete_company: { args: { id: UUID }; returns: null }; // VALIDATION 'Company has cases; mark it Inactive instead.'
  company_case_count: { args: { company_id: UUID }; returns: number };

  // ---- documents (metadata; file bytes go through EngineFiles / the HTTP upload endpoint)
  list_categories: { args: Record<string, never>; returns: DocumentCategory[] }; // system first by sort_order, then name
  create_category: { args: { name: string }; returns: DocumentCategory };
  list_documents: {
    args: { case_id: UUID; include_deleted?: boolean; only_deleted?: boolean };
    returns: CaseDocumentWithCategory[]; // uploaded_at desc
  };

  // ---- notifications
  list_notifications: { args: { page?: number; page_size?: number; unread_only?: boolean }; returns: Paged<AppNotification> };
  unread_notification_count: { args: Record<string, never>; returns: number };

  // ---- settings / profile
  get_settings: { args: Record<string, never>; returns: AppSettings };
  update_settings: { args: { vakalatnama_days: number; jawabdawa_sent_days: number; registration_days: number }; returns: AppSettings };
  get_profile: { args: Record<string, never>; returns: Profile };
  update_profile: { args: { full_name?: string | null; email?: string | null; phone?: string | null }; returns: Profile };

  // ---- email (reminders opened in Gmail; the app never sends mail itself)
  list_email_contacts: { args: { company_id?: UUID | null; include_global?: boolean }; returns: EmailContact[] }; // company_id given: that company's contacts (+ global ones when include_global); omitted: all; null: only global. Sorted by name/email.
  create_email_contact: { args: { input: EmailContactInput }; returns: EmailContact }; // VALIDATION 'Enter a valid email address.'; DUPLICATE 'This email is already saved for this company.' (case-insensitive, per scope)
  update_email_contact: { args: { id: UUID; patch: Partial<EmailContactInput> }; returns: EmailContact };
  delete_email_contact: { args: { id: UUID }; returns: null };
  list_email_templates: { args: { purpose?: EmailTemplatePurpose }; returns: EmailTemplate[] }; // default first, then name
  create_email_template: { args: { input: EmailTemplateInput }; returns: EmailTemplate };
  update_email_template: { args: { id: UUID; patch: Partial<EmailTemplateInput> }; returns: EmailTemplate };
  delete_email_template: { args: { id: UUID }; returns: null }; // VALIDATION 'Keep at least one template.' for the last one of a purpose
  /** Companies that have Jawabdawa Pending cases (WS sent, signed copy awaited), most cases first. */
  list_jawabdawa_pending_by_company: { args: Record<string, never>; returns: JawabdawaPendingCompany[] };
  /**
   * Builds a reminder for one company's Jawabdawa Pending cases: rendered subject/body (template placeholders filled),
   * the cases, the WS documents to attach (latest non-deleted 'jawabdawa_draft' per case, else latest 'jawabdawa_signed'),
   * and suggested recipients from the contacts' default_field (company contacts + global contacts).
   * case_ids defaults to all of the company's Jawabdawa Pending cases; each must be one (VALIDATION otherwise).
   */
  prepare_jawabdawa_reminder: { args: { company_id: UUID; template_id?: UUID; case_ids?: UUID[] }; returns: EmailDraft };
  /** Records "Reminder email prepared" in each case's history (event 'email_prepared'; metadata keeps reference + recipients). */
  log_email_prepared: {
    args: { case_ids: UUID[]; reference: string; subject: string; template_name: string; to: string[]; cc: string[]; bcc: string[]; attachment_count: number };
    returns: null;
  };

  // ---- sync
  /** Monotonic counter bumped on every committed write. Web portal long-polls it to refresh. */
  get_change_version: { args: Record<string, never>; returns: number };

  // ---- backup health (the phone reports it; the web portal shows a "not backed up" banner)
  /** Phone-only. Stores the phone's backup status; bumps change_version only when the values change. */
  set_backup_status: { args: BackupStatusInput; returns: BackupStatusInfo };
  /** Last status the phone reported (all-null/false with updated_at null when never reported). */
  get_backup_status: { args: Record<string, never>; returns: BackupStatusInfo };
}

/** What the phone reports about its backups (`set_backup_status`). Timestamps are ISO-8601 UTC. */
export interface BackupStatusInput {
  /** A Google account is linked for Drive backup. */
  drive_connected: boolean;
  /** This app build has Google Drive backup available (OAuth client configured). */
  drive_configured: boolean;
  /** Last successful Google Drive backup. */
  last_backup_at: string | null;
  /** Last backup file saved by hand. */
  last_file_backup_at: string | null;
}

export interface BackupStatusInfo extends BackupStatusInput {
  /** When the phone last reported (null = never). */
  updated_at: string | null;
}
export type EngineMethodName = keyof EngineContract;
export type EngineArgs<M extends EngineMethodName> = EngineContract[M]['args'];
export type EngineResult<M extends EngineMethodName> = EngineContract[M]['returns'];

/**
 * Methods the web portal may call over HTTP. Anything not listed (pairing management, backup/restore, daily jobs,
 * demo data) is phone-only and MUST be rejected by the HTTP router with 404.
 */
export const HTTP_ALLOWED_METHODS = [
  'create_case', 'update_case',
  'mark_vakalatnama_received', 'mark_jawabdawa_prepared', 'mark_jawabdawa_sent', 'mark_jawabdawa_received',
  'send_for_registration', 'mark_registration_received', 'transfer_to_allocated', 'assign_to_other_advocate',
  'archive_case', 'close_case', 'restore_case',
  'update_document', 'soft_delete_document', 'restore_document',
  'get_dashboard', 'search_cases', 'mark_notification_read', 'mark_all_notifications_read', 'get_report',
  'list_queue', 'get_case', 'get_activity',
  'list_companies', 'get_company', 'create_company', 'update_company', 'delete_company', 'company_case_count',
  'list_categories', 'create_category', 'list_documents',
  'list_notifications', 'unread_notification_count',
  'get_settings', 'update_settings', 'get_profile', 'update_profile',
  'get_change_version',
  'get_backup_status',
  'list_email_contacts', 'create_email_contact', 'update_email_contact', 'delete_email_contact',
  'list_email_templates', 'create_email_template', 'update_email_template', 'delete_email_template',
  'list_jawabdawa_pending_by_company', 'prepare_jawabdawa_reminder', 'log_email_prepared',
] as const satisfies readonly EngineMethodName[];

/** Same codes as the Supabase build plus local ones. */
export const ENGINE_ERROR_CODES = [
  'INVALID_TRANSITION',
  'NOT_FOUND',
  'VALIDATION',
  'COMPANY_INACTIVE',
  'DUPLICATE',
  'AUTH', // web: not paired / token expired / wrong pairing code
  'TOO_MANY_ATTEMPTS', // pairing lockout
  'STORAGE', // file missing / write failed
  'UNKNOWN',
] as const;
export type EngineErrorCode = (typeof ENGINE_ERROR_CODES)[number];

/** JSON error body of every non-2xx /api response, and the shape EngineError serialises to. */
export interface EngineErrorBody {
  error: { code: EngineErrorCode; message: string; detail?: string };
}

/**
 * PHONE HTTP PROTOCOL (served by the phone; the dev server in apps/devserver implements the same).
 * All /api paths except health, pair and files/<ticket> need `Authorization: Bearer <token>`.
 * JSON success bodies are `{ "data": ... }`; errors are EngineErrorBody with status 400 (VALIDATION, INVALID_TRANSITION,
 * COMPANY_INACTIVE), 401 (AUTH), 404 (NOT_FOUND / unknown method), 409 (DUPLICATE), 413 (file too large),
 * 429 (TOO_MANY_ATTEMPTS, with Retry-After seconds), 500 (UNKNOWN/STORAGE).
 */
export const PHONE_HTTP = {
  health: 'GET /api/health', // → { data: { app: 'case-diary', version: string, advocate: string | null } }
  pair: 'POST /api/pair', // body { code: string, device_name?: string, remember?: boolean } → { data: { token: string, idle_timeout_minutes: number, trusted_until: string | null } }
  // Remembered (trusted) tokens that were idle for tokenIdleMinutes (or locked by /api/lock) answer every call with
  // 401 { code: 'AUTH', detail: 'LOCKED' } except unlock and logout.
  unlock: 'POST /api/unlock', // body { pin: string } → { data: { device: PairedDevice } }; wrong PIN 401 AUTH, PIN lockout 429; 404 when the phone has no PIN check
  lock: 'POST /api/lock', // locks a remembered token now (client idle timer); revokes an ordinary one → { data: { locked: boolean } }
  logout: 'POST /api/logout', // revokes the bearer token → { data: null }
  session: 'GET /api/session', // → { data: { device: PairedDevice } } (401 when not valid)
  call: 'POST /api/call/:method', // body = EngineArgs<method> → { data: EngineResult<method> }
  upload: 'POST /api/upload', // query case_id, category_id, file_name, mime_type?; raw body = file bytes → { data: UploadResult }
  fileTicket: 'POST /api/files/ticket', // body { document_id, download?: boolean } → { data: { url: '/api/files/<ticket>' } }
  file: 'GET /api/files/:ticket', // no auth header (ticket valid 5 min); streams the file with Content-Type/Disposition
  exportReport: 'POST /api/reports/export', // body ReportRequest → file bytes (Content-Disposition attachment)
  changes: 'GET /api/changes', // query since=<n>&wait=<seconds ≤ 25> → { data: { version: number } } as soon as version > since
} as const;

export const PHONE_SERVER_DEFAULTS = {
  port: 8080,
  pairingCodeLength: 6,
  pairingMaxFailures: 5, // then pairing is locked for pairingLockMinutes and the code rotates
  pairingLockMinutes: 5,
  tokenIdleMinutes: 30, // token expires after 30 min without requests (same as the old idle sign-out)
  trustedDays: 30, // "Remember this laptop": token lives 30 days from pairing; idle → locked (app PIN unlocks)
  unlockMaxFailures: 5, // wrong PINs in a row on one remembered token → that token is revoked (pair again)
  fileTicketSeconds: 300,
  maxJsonBodyBytes: 1024 * 1024,
} as const;

export interface UploadResult {
  document_id: UUID;
  storage_path: string; // file key inside the engine FileStore: `${case_id}/${uuid}-${safe_file_name}`
  mime_type: string;
  size_bytes: number;
}

// ---------------------------------------------------------------- email

export type RecipientField = 'to' | 'cc' | 'bcc';

/** A saved email address: a company contact (company_id set) or one of the advocate's own regulars (company_id null). */
export interface EmailContact {
  id: UUID;
  company_id: UUID | null;
  name: string | null;
  email: string; // stored trimmed + lower-cased
  designation: string | null; // e.g. "Claims Manager", "Panel advocate desk", "My office"
  default_field: RecipientField | null; // pre-selected as To / CC / BCC when composing; null = not pre-selected
  created_at: Timestamp;
  updated_at: Timestamp;
}
export interface EmailContactInput {
  company_id?: UUID | null;
  name?: string | null;
  email: string;
  designation?: string | null;
  default_field?: RecipientField | null;
}

export const EMAIL_TEMPLATE_PURPOSES = ['jawabdawa_pending'] as const;
export type EmailTemplatePurpose = (typeof EMAIL_TEMPLATE_PURPOSES)[number];

export interface EmailTemplate {
  id: UUID;
  name: string;
  purpose: EmailTemplatePurpose;
  subject: string;
  body: string; // plain text with {placeholders}
  is_default: boolean; // the one pre-selected for its purpose
  created_at: Timestamp;
  updated_at: Timestamp;
}
export interface EmailTemplateInput {
  name: string;
  purpose: EmailTemplatePurpose;
  subject: string;
  body: string;
  is_default?: boolean;
}

/** Placeholders usable in subject and body; unknown {words} are left as typed. */
export const EMAIL_PLACEHOLDERS = {
  '{company_name}': 'Insurance company name',
  '{case_count}': 'Number of cases in the email',
  '{cases_table}': 'Numbered list of the cases (case no., parties, claim no., sent date, days waiting)',
  '{advocate_name}': 'Your name (Settings → Your details)',
  '{advocate_phone}': 'Your phone number',
  '{advocate_email}': 'Your email address',
  '{today}': "Today's date, e.g. 01 Dec 2026",
  '{reference}': 'Reference code of this email, e.g. WS-7K3QD (put it in the subject so replies can be found)',
} as const;

export interface JawabdawaPendingCompany {
  company_id: UUID;
  company_name: string;
  case_count: number;
  oldest_days_pending: number; // days since the WS was sent, for the oldest case
  contact_count: number; // saved contacts of this company
  last_reminder_at: Timestamp | null; // latest email_prepared for any of these cases
}

export interface EmailDraftCase {
  id: UUID;
  case_code: string;
  case_number: string | null;
  case_title: string;
  claimant_name: string;
  claim_number: string | null;
  sent_at: Timestamp | null; // jawabdawa sent to company
  days_pending: number | null;
  reminder_count: number; // email_prepared events since the WS was sent
  last_reminder_at: Timestamp | null;
  last_reference: string | null;
}
export interface EmailDraftAttachment {
  document_id: UUID;
  case_id: UUID;
  case_code: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  category_code: string;
  category_name: string;
  uploaded_at: Timestamp;
  /** True for WS documents ('jawabdawa_draft' / 'jawabdawa_signed'): ticked by default when composing. */
  suggested: boolean;
}
export interface EmailDraft {
  reference: string; // fresh per draft: 'WS-' + 5 chars of Crockford base32, e.g. WS-7K3QD
  company: { id: UUID; name: string };
  template: { id: UUID; name: string };
  subject: string;
  body: string;
  cases: EmailDraftCase[];
  /** Every non-deleted document of the selected cases (by case, WS documents first, then newest first). The UI ticks
   *  the `suggested` ones by default and lets the user add or remove any. */
  attachments: EmailDraftAttachment[];
  recipients: { to: string[]; cc: string[]; bcc: string[] };
}
