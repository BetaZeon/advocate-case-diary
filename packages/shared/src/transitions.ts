import type {
  CaseLifecycle,
  JawabdawaStage,
  RegistrationStatus,
  VakalatnamaStatus,
} from './enums';

/**
 * The state machine. The DB RPCs (supabase/migrations) enforce exactly these rules;
 * the UIs use `availableActions()` to decide which buttons to show.
 * If you change a rule here you MUST change the matching RPC guard and pgTAP test.
 */

export interface CaseStateSnapshot {
  lifecycle: CaseLifecycle;
  previous_lifecycle: CaseLifecycle | null;
  vakalatnama_status: VakalatnamaStatus;
  jawabdawa_stage: JawabdawaStage;
  registration_status: RegistrationStatus;
}

export const CASE_ACTIONS = [
  'mark_vakalatnama_received',
  'mark_jawabdawa_prepared',
  'mark_jawabdawa_sent',
  'mark_jawabdawa_received',
  'send_for_registration',
  'mark_registration_received',
  'transfer_to_allocated',
  'assign_to_other_advocate',
  'archive_case',
  'close_case',
  'restore_case',
] as const;
export type CaseAction = (typeof CASE_ACTIONS)[number];

/** Actions that must show a confirmation dialog before calling the RPC (open decision 6). */
export const CONFIRM_ACTIONS: ReadonlySet<CaseAction> = new Set<CaseAction>([
  'transfer_to_allocated',
  'assign_to_other_advocate',
  'archive_case',
  'close_case',
  'restore_case',
]);

export const ACTION_LABELS: Record<CaseAction, string> = {
  mark_vakalatnama_received: 'Vakalatnama Received',
  mark_jawabdawa_prepared: 'Mark Jawabdawa Prepared',
  mark_jawabdawa_sent: 'Mark as Sent to Company',
  mark_jawabdawa_received: 'Jawabdawa Received',
  send_for_registration: 'Send for Registration',
  mark_registration_received: 'Registered Case Received',
  transfer_to_allocated: 'Transfer to My Allocated Cases',
  assign_to_other_advocate: 'Assigned to Another Advocate',
  archive_case: 'Archive Case',
  close_case: 'Close Case',
  restore_case: 'Restore Case',
};

type Guard = (s: CaseStateSnapshot) => boolean;

/** Preconditions — mirrored 1:1 by the RPC guards. */
export const ACTION_GUARDS: Record<CaseAction, Guard> = {
  mark_vakalatnama_received: (s) => s.lifecycle === 'allocated' && s.vakalatnama_status === 'pending_receipt',
  mark_jawabdawa_prepared: (s) => s.lifecycle === 'allocated' && s.jawabdawa_stage === 'pending_preparation',
  // Allowed from pending_preparation too (advocate may skip the explicit "prepared" step)
  mark_jawabdawa_sent: (s) =>
    s.lifecycle === 'allocated' && (s.jawabdawa_stage === 'pending_preparation' || s.jawabdawa_stage === 'prepared'),
  mark_jawabdawa_received: (s) => s.lifecycle === 'allocated' && s.jawabdawa_stage === 'sent_to_company',
  send_for_registration: (s) =>
    s.lifecycle === 'allocated' && (s.registration_status === 'not_sent' || s.registration_status === 'transferred'),
  mark_registration_received: (s) => s.lifecycle === 'registration_pending' && s.registration_status === 'sent',
  transfer_to_allocated: (s) =>
    s.lifecycle === 'registration_pending' && s.registration_status === 'received_awaiting_decision',
  assign_to_other_advocate: (s) =>
    s.lifecycle === 'registration_pending' && s.registration_status === 'received_awaiting_decision',
  archive_case: (s) => s.lifecycle === 'allocated' || s.lifecycle === 'registration_pending' || s.lifecycle === 'closed',
  close_case: (s) => s.lifecycle === 'allocated',
  restore_case: (s) => s.lifecycle === 'archived' || s.lifecycle === 'closed',
};

/**
 * Effects (documentation + used by optimistic UI). DB RPCs implement the same:
 * - mark_vakalatnama_received: vakalatnama_status=received, received_at=p_at
 * - mark_jawabdawa_prepared:   stage=prepared, prepared_at=p_at
 * - mark_jawabdawa_sent:       stage=sent_to_company, sent_at=p_at (prepared_at=coalesce(prepared_at,p_at))
 * - mark_jawabdawa_received:   stage=signed_received, received_at=p_at
 * - send_for_registration:     lifecycle=registration_pending, registration_status=sent, sent_at=p_at
 * - mark_registration_received: registration_status=received_awaiting_decision, received_at=p_at
 * - transfer_to_allocated:     lifecycle=allocated, registration_status=transferred, decided_at=now()
 *                              (vakalatnama/jawabdawa tracking now count toward queues)
 * - assign_to_other_advocate:  lifecycle=archived, archive_reason=assigned_to_other_advocate,
 *                              registration_status=assigned_to_other, previous_lifecycle=registration_pending
 * - archive_case:              previous_lifecycle=lifecycle, lifecycle=archived, archive_reason, archived_at=now()
 * - close_case:                previous_lifecycle=lifecycle, lifecycle=closed, close_reason, closed_at=now()
 * - restore_case:              lifecycle=coalesce(previous_lifecycle,'allocated'); clears reasons/timestamps;
 *                              if registration_status=assigned_to_other → registration_status=received_awaiting_decision
 *                              and lifecycle=registration_pending
 */

export function canPerform(action: CaseAction, s: CaseStateSnapshot): boolean {
  return ACTION_GUARDS[action](s);
}

export function availableActions(s: CaseStateSnapshot): CaseAction[] {
  return CASE_ACTIONS.filter((a) => ACTION_GUARDS[a](s));
}

/** Queue membership predicates — mirrored by the SQL views. */
export const QUEUES = {
  my_allocated: (s: CaseStateSnapshot) => s.lifecycle === 'allocated',
  vakalatnama_pending: (s: CaseStateSnapshot) =>
    s.lifecycle === 'allocated' && s.vakalatnama_status === 'pending_receipt',
  jawabdawa_to_send: (s: CaseStateSnapshot) =>
    s.lifecycle === 'allocated' && (s.jawabdawa_stage === 'pending_preparation' || s.jawabdawa_stage === 'prepared'),
  jawabdawa_pending: (s: CaseStateSnapshot) => s.lifecycle === 'allocated' && s.jawabdawa_stage === 'sent_to_company',
  registration_pending: (s: CaseStateSnapshot) => s.lifecycle === 'registration_pending',
  archived: (s: CaseStateSnapshot) => s.lifecycle === 'archived' || s.lifecycle === 'closed',
} as const;
export type QueueKey = keyof typeof QUEUES;

export const QUEUE_LABELS: Record<QueueKey, string> = {
  my_allocated: 'My Allocated Cases',
  vakalatnama_pending: 'Vakalatnama Pending',
  jawabdawa_to_send: 'Jawabdawa To Be Sent',
  jawabdawa_pending: 'Jawabdawa Pending',
  registration_pending: 'Registration Pending',
  archived: 'Archived / Closed',
};

/** One plain-language line per queue, shown under the label on dashboards and queue pickers. */
export const QUEUE_DESCRIPTIONS: Record<QueueKey, string> = {
  my_allocated: 'All active cases assigned to you',
  vakalatnama_pending: 'Waiting for the signed vakalatnama',
  jawabdawa_to_send: 'To prepare and send to the company',
  jawabdawa_pending: 'Sent to the company, waiting for the signed copy',
  registration_pending: 'Waiting for registration or your decision',
  archived: 'Closed, transferred or assigned to another advocate',
};

/**
 * days_pending reference date per queue. All dates are IST calendar dates: the SQL views compute
 * private.today_ist() - ref, with timestamps converted as (ts at time zone 'Asia/Kolkata')::date.
 * - vakalatnama_pending: cases.appointment_date, or — when registration_status = 'transferred' —
 *                        greatest(appointment_date, registration_tracking.decided_at (IST date)),
 *                        so ageing restarts when a case comes back from registration
 * - jawabdawa_to_send:   same reference as vakalatnama_pending
 * - jawabdawa_pending:   jawabdawa_tracking.sent_at
 * - registration_pending: registration_tracking.sent_at
 * - my_allocated / archived: null
 * is_overdue = days_pending > threshold from app_settings (vakalatnama_days, jawabdawa_sent_days
 * [used for both jawabdawa queues], registration_days). get_dashboard (overdue), get_report (queue + ageing
 * reports; "Pending Since" = today - days_pending) and the overdue notification job all read these views.
 */
