/**
 * Status vocabularies. These string values are the source of truth and MUST match
 * the Postgres enum types created in supabase/migrations (same names, same order).
 */

export const CASE_LIFECYCLE = ['allocated', 'registration_pending', 'closed', 'archived'] as const;
export type CaseLifecycle = (typeof CASE_LIFECYCLE)[number];

export const VAKALATNAMA_STATUS = ['pending_receipt', 'received'] as const;
export type VakalatnamaStatus = (typeof VAKALATNAMA_STATUS)[number];

export const JAWABDAWA_STAGE = [
  'pending_preparation',
  'prepared',
  'sent_to_company',
  'signed_received',
] as const;
export type JawabdawaStage = (typeof JAWABDAWA_STAGE)[number];

export const REGISTRATION_STATUS = [
  'not_sent',
  'sent',
  'received_awaiting_decision',
  'transferred',
  'assigned_to_other',
] as const;
export type RegistrationStatus = (typeof REGISTRATION_STATUS)[number];

export const CLOSE_REASON = ['disposed', 'settled', 'withdrawn', 'other'] as const;
export type CloseReason = (typeof CLOSE_REASON)[number];

export const ARCHIVE_REASON = ['assigned_to_other_advocate', 'no_longer_required', 'other'] as const;
export type ArchiveReason = (typeof ARCHIVE_REASON)[number];

export const COMPANY_STATUS = ['active', 'inactive'] as const;
export type CompanyStatus = (typeof COMPANY_STATUS)[number];

/** Activity event types written to case_activity.event_type */
export const ACTIVITY_EVENT = [
  'case_created',
  'case_updated',
  'vakalatnama_received',
  'jawabdawa_prepared',
  'jawabdawa_sent',
  'jawabdawa_received',
  'registration_sent',
  'registration_received',
  'transferred_to_allocated',
  'assigned_to_other_advocate',
  'case_archived',
  'case_closed',
  'case_restored',
  'document_uploaded',
  'document_updated',
  'document_deleted',
  'document_restored',
  'email_prepared',
] as const;
export type ActivityEvent = (typeof ACTIVITY_EVENT)[number];

/** Notification types written to notifications.type */
export const NOTIFICATION_TYPE = [
  'case_added',
  'vakalatnama_received',
  'jawabdawa_received',
  'jawabdawa_sent',
  'registration_sent',
  'registration_received',
  'transferred_to_allocated',
  'case_archived',
  'overdue_vakalatnama',
  'overdue_jawabdawa',
  'overdue_registration',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPE)[number];

/** Seeded system document categories (document_categories.code). Custom categories have code = null. */
export const SYSTEM_DOCUMENT_CATEGORIES = [
  { code: 'appointment_letter', name: 'Appointment Letter' },
  { code: 'vakalatnama', name: 'Vakalatnama' },
  { code: 'jawabdawa_draft', name: 'Jawabdawa – Draft' },
  { code: 'jawabdawa_signed', name: 'Jawabdawa – Signed' },
  { code: 'fir', name: 'FIR' },
  { code: 'charge_sheet', name: 'Charge Sheet' },
  { code: 'insurance_policy', name: 'Insurance Policy' },
  { code: 'claim_form', name: 'Claim Form' },
  { code: 'medical_documents', name: 'Medical Documents' },
  { code: 'investigation_report', name: 'Investigation Report' },
  { code: 'court_orders', name: 'Court Orders' },
  { code: 'other_documents', name: 'Other Documents' },
] as const;
export type SystemDocumentCategoryCode = (typeof SYSTEM_DOCUMENT_CATEGORIES)[number]['code'];

/** Upload rules (BRD §8.3 + open decision 2) */
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
export const ALLOWED_UPLOAD_MIME: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};
export const STORAGE_BUCKET = 'case-documents';
export const TRASH_RETENTION_DAYS = 30;

export const DEFAULT_REMINDER_THRESHOLDS = {
  vakalatnama_days: 15,
  jawabdawa_sent_days: 10,
  registration_days: 30,
} as const;

/** Human labels for UI (shared by web + mobile) */
export const LABELS = {
  lifecycle: {
    allocated: 'Allocated',
    registration_pending: 'Registration Pending',
    closed: 'Closed',
    archived: 'Archived',
  } satisfies Record<CaseLifecycle, string>,
  vakalatnama: {
    pending_receipt: 'Pending Receipt',
    received: 'Received',
  } satisfies Record<VakalatnamaStatus, string>,
  jawabdawa: {
    pending_preparation: 'Pending Preparation',
    prepared: 'Prepared',
    sent_to_company: 'Sent to Company',
    signed_received: 'Signed Copy Received',
  } satisfies Record<JawabdawaStage, string>,
  registration: {
    not_sent: 'Not Sent',
    sent: 'Sent for Registration',
    received_awaiting_decision: 'Received – Decision Pending',
    transferred: 'Transferred to Allocated Cases',
    assigned_to_other: 'Assigned to Another Advocate',
  } satisfies Record<RegistrationStatus, string>,
  closeReason: {
    disposed: 'Disposed',
    settled: 'Settled',
    withdrawn: 'Withdrawn',
    other: 'Other',
  } satisfies Record<CloseReason, string>,
  archiveReason: {
    assigned_to_other_advocate: 'Assigned to another advocate',
    no_longer_required: 'No longer required',
    other: 'Other',
  } satisfies Record<ArchiveReason, string>,
} as const;
