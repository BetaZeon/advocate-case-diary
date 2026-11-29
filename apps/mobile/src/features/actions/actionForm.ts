/**
 * Pure mapping between the mobile action form (bottom sheet) and `performAction` inputs.
 * Kept free of React / RN so it is unit-tested directly.
 */
import type { CaseActionInputMap } from '@cms/api/core';
import {
  ARCHIVE_REASON,
  CLOSE_REASON,
  LABELS,
  availableActions,
  type ArchiveReason,
  type CaseAction,
  type CaseStateSnapshot,
  type CloseReason,
} from '@cms/shared';

export type ReasonKind = 'close' | 'archive' | null;

export interface ActionFieldConfig {
  /** Show the "Date" picker (defaults to today → server now()). */
  date: boolean;
  dateLabel: string;
  /** Show courier name + reference. */
  courier: boolean;
  /** Reason picker (close / archive). */
  reason: ReasonKind;
  remarksLabel: string;
  /** Remarks are mandatory (assign_to_other_advocate: the company's reason, BRD §9). */
  remarksRequired: boolean;
}

const COURIER: ReadonlySet<CaseAction> = new Set(['mark_vakalatnama_received', 'mark_jawabdawa_sent', 'mark_jawabdawa_received']);
const DATED: ReadonlySet<CaseAction> = new Set([
  'mark_vakalatnama_received',
  'mark_jawabdawa_prepared',
  'mark_jawabdawa_sent',
  'mark_jawabdawa_received',
  'send_for_registration',
  'mark_registration_received',
]);

const DATE_LABELS: Partial<Record<CaseAction, string>> = {
  mark_vakalatnama_received: 'Received on',
  mark_jawabdawa_prepared: 'Prepared on',
  mark_jawabdawa_sent: 'Sent on',
  mark_jawabdawa_received: 'Received on',
  send_for_registration: 'Sent on',
  mark_registration_received: 'Received on',
};

export function actionFields(action: CaseAction): ActionFieldConfig {
  const reason: ReasonKind = action === 'close_case' ? 'close' : action === 'archive_case' ? 'archive' : null;
  let remarksLabel = 'Remarks';
  if (reason || action === 'restore_case') remarksLabel = 'Note';
  if (action === 'assign_to_other_advocate') remarksLabel = 'Reason for reassignment';
  return {
    remarksRequired: action === 'assign_to_other_advocate',
    date: DATED.has(action),
    dateLabel: DATE_LABELS[action] ?? 'Date',
    courier: COURIER.has(action),
    reason,
    remarksLabel,
  };
}

export function reasonOptions(kind: Exclude<ReasonKind, null>): { value: string; label: string }[] {
  return kind === 'close'
    ? CLOSE_REASON.map((v) => ({ value: v, label: LABELS.closeReason[v] }))
    : ARCHIVE_REASON.map((v) => ({ value: v, label: LABELS.archiveReason[v] }));
}

export interface ActionFormValues {
  /** YYYY-MM-DD (local) or null/'' = now. */
  date?: string | null;
  courierName?: string;
  courierRef?: string;
  remarks?: string;
  reason?: string | null;
}

export class ActionFormError extends Error {
  constructor(
    readonly field: keyof ActionFormValues,
    message: string,
  ) {
    super(message);
    this.name = 'ActionFormError';
  }
}

/** Local calendar date as YYYY-MM-DD. */
export function localIsoDate(d: Date = new Date()): string {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

/**
 * Event timestamp for the RPC `p_at`:
 *  - no date / today → undefined (DB uses now(), keeping the real time of day)
 *  - a past date → noon IST that day (avoids the date shifting across time zones)
 *  - future → error
 */
export function dateToAt(date: string | null | undefined, today: string = localIsoDate()): string | undefined {
  if (!date) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ActionFormError('date', 'Use a valid date');
  if (date > today) throw new ActionFormError('date', 'Date cannot be in the future');
  if (date === today) return undefined;
  return `${date}T12:00:00+05:30`;
}

const trimOrUndef = (s: string | null | undefined): string | undefined => {
  const t = s?.trim();
  return t ? t : undefined;
};

/** Form values → the exact `input` object for `performAction(client, caseId, action, input)`. */
export function buildActionInput<A extends CaseAction>(
  action: A,
  values: ActionFormValues,
  today: string = localIsoDate(),
): CaseActionInputMap[A] {
  const remarks = trimOrUndef(values.remarks);
  let out: unknown;
  switch (action as CaseAction) {
    case 'mark_vakalatnama_received':
    case 'mark_jawabdawa_sent':
    case 'mark_jawabdawa_received':
      out = {
        at: dateToAt(values.date, today),
        courier_name: trimOrUndef(values.courierName),
        courier_ref: trimOrUndef(values.courierRef),
        remarks,
      };
      break;
    case 'mark_jawabdawa_prepared':
    case 'send_for_registration':
    case 'mark_registration_received':
      out = { at: dateToAt(values.date, today), remarks };
      break;
    case 'transfer_to_allocated':
      out = { remarks };
      break;
    case 'assign_to_other_advocate':
      if (!remarks || remarks.length < 3) throw new ActionFormError('remarks', 'Enter the reason (at least 3 characters)');
      out = { reason: remarks };
      break;
    case 'close_case': {
      const reason = values.reason;
      if (!reason || !(CLOSE_REASON as readonly string[]).includes(reason)) throw new ActionFormError('reason', 'Select a reason');
      out = { reason: reason as CloseReason, note: remarks };
      break;
    }
    case 'archive_case': {
      const reason = values.reason;
      if (!reason || !(ARCHIVE_REASON as readonly string[]).includes(reason)) throw new ActionFormError('reason', 'Select a reason');
      out = { reason: reason as ArchiveReason, note: remarks };
      break;
    }
    case 'restore_case':
      out = { note: remarks };
      break;
    default:
      throw new ActionFormError('remarks', `Unknown action: ${String(action)}`);
  }
  // drop undefined keys so DB defaults apply
  return Object.fromEntries(Object.entries(out as Record<string, unknown>).filter(([, v]) => v !== undefined)) as CaseActionInputMap[A];
}

/** Preferred one-tap actions per queue, in priority order. */
const QUEUE_PREFERRED: Record<string, CaseAction[]> = {
  my_allocated: ['mark_vakalatnama_received', 'mark_jawabdawa_sent', 'mark_jawabdawa_received'],
  vakalatnama_pending: ['mark_vakalatnama_received'],
  jawabdawa_to_send: ['mark_jawabdawa_sent'],
  jawabdawa_pending: ['mark_jawabdawa_received'],
  registration_pending: ['mark_registration_received', 'transfer_to_allocated'],
  archived: ['restore_case'],
};

/** The primary action for a row in a queue: the first preferred action the row's state allows. */
export function primaryActionFor(queue: string, state: CaseStateSnapshot): CaseAction | null {
  const allowed = availableActions(state);
  return (QUEUE_PREFERRED[queue] ?? []).find((a) => allowed.includes(a)) ?? null;
}
