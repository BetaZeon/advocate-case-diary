/**
 * Port of the views v_case_list + v_* queue views (migrations 004 + 012): queue membership, days_pending and
 * is_overdue, computed in TypeScript from one joined query. IST calendar dates throughout.
 */
import { DEFAULT_REMINDER_THRESHOLDS, LOCAL_OWNER_ID, type CaseListItem, type QueueKey } from '@cms/shared';
import type { Ctx } from './context';
import { daysBetween, istDate, todayIst } from './ist';

export interface CaseListRow extends CaseListItem {
  /** registration_tracking.decided_at (not part of CaseListItem; stripped before returning). */
  _decided_at: string | null;
}

const BASE_SQL = `
SELECT c.id, c.case_code, c.case_number, c.case_title, c.claimant_name, c.opposite_party_name,
       c.company_id, co.name AS company_name, c.appointment_ref_no, c.appointment_date, c.claim_number, c.vehicle_reg_no,
       c.lifecycle, c.previous_lifecycle, v.status AS vakalatnama_status, j.stage AS jawabdawa_stage,
       r.status AS registration_status, j.sent_at AS jawabdawa_sent_at, r.sent_at AS registration_sent_at,
       c.close_reason, c.archive_reason, c.created_at,
       max(c.updated_at, v.updated_at, j.updated_at, r.updated_at) AS last_updated_at,
       r.decided_at AS _decided_at
  FROM cases c
  JOIN companies co ON co.id = c.company_id
  JOIN vakalatnama_tracking v ON v.case_id = c.id
  JOIN jawabdawa_tracking j ON j.case_id = c.id
  JOIN registration_tracking r ON r.case_id = c.id`;

/** v_case_list rows (days_pending null, is_overdue false), optionally filtered by a SQL WHERE on aliases c/co/v/j/r. */
export function loadCaseList(ctx: Ctx, where = '', params: (string | number | null)[] = []): CaseListRow[] {
  const rows = ctx.db.all<Omit<CaseListRow, 'days_pending' | 'is_overdue'>>(`${BASE_SQL}${where ? ` WHERE ${where}` : ''}`, params);
  return rows.map((r) => ({ ...r, days_pending: null, is_overdue: false }));
}

export function stripInternal(r: CaseListRow): CaseListItem {
  const { _decided_at: _d, ...rest } = r;
  return rest;
}

export interface Thresholds {
  vakalatnama_days: number;
  jawabdawa_sent_days: number;
  registration_days: number;
}

export function getThresholds(ctx: Ctx): Thresholds {
  const s = ctx.db.get<Thresholds>(
    `SELECT vakalatnama_days, jawabdawa_sent_days, registration_days FROM app_settings WHERE owner_id = ?`,
    [LOCAL_OWNER_ID],
  );
  return {
    vakalatnama_days: s?.vakalatnama_days ?? DEFAULT_REMINDER_THRESHOLDS.vakalatnama_days,
    jawabdawa_sent_days: s?.jawabdawa_sent_days ?? DEFAULT_REMINDER_THRESHOLDS.jawabdawa_sent_days,
    registration_days: s?.registration_days ?? DEFAULT_REMINDER_THRESHOLDS.registration_days,
  };
}

/** Queue membership predicates (QUEUES in @cms/shared, = the view WHERE clauses). */
export function inQueue(queue: QueueKey | 'all', r: CaseListItem): boolean {
  switch (queue) {
    case 'all':
      return true;
    case 'my_allocated':
      return r.lifecycle === 'allocated';
    case 'vakalatnama_pending':
      return r.lifecycle === 'allocated' && r.vakalatnama_status === 'pending_receipt';
    case 'jawabdawa_to_send':
      return r.lifecycle === 'allocated' && (r.jawabdawa_stage === 'pending_preparation' || r.jawabdawa_stage === 'prepared');
    case 'jawabdawa_pending':
      return r.lifecycle === 'allocated' && r.jawabdawa_stage === 'sent_to_company';
    case 'registration_pending':
      return r.lifecycle === 'registration_pending';
    case 'archived':
      return r.lifecycle === 'archived' || r.lifecycle === 'closed';
    default:
      return false;
  }
}

/** Reference date (IST) the queue ages from, or null for queues without ageing. */
export function ageingReference(queue: QueueKey | 'all', r: CaseListRow): string | null {
  switch (queue) {
    case 'vakalatnama_pending':
    case 'jawabdawa_to_send': {
      if (r.registration_status === 'transferred' && r._decided_at) {
        const decided = istDate(r._decided_at);
        return decided > r.appointment_date ? decided : r.appointment_date;
      }
      return r.appointment_date;
    }
    case 'jawabdawa_pending':
      return r.jawabdawa_sent_at ? istDate(r.jawabdawa_sent_at) : null;
    case 'registration_pending':
      return r.registration_sent_at ? istDate(r.registration_sent_at) : null;
    default:
      return null;
  }
}

function thresholdFor(queue: QueueKey | 'all', t: Thresholds): number | null {
  switch (queue) {
    case 'vakalatnama_pending':
      return t.vakalatnama_days;
    case 'jawabdawa_to_send':
    case 'jawabdawa_pending':
      return t.jawabdawa_sent_days;
    case 'registration_pending':
      return t.registration_days;
    default:
      return null;
  }
}

export function queueThreshold(queue: QueueKey, t: Thresholds): number | null {
  return thresholdFor(queue, t);
}

/** Rows of one queue view with days_pending / is_overdue as the SQL view computes them. */
export function queueRows(ctx: Ctx, queue: QueueKey | 'all', rows?: CaseListRow[], today?: string): CaseListRow[] {
  const all = rows ?? loadCaseList(ctx);
  const t = getThresholds(ctx);
  const day = today ?? todayIst(ctx.now());
  const threshold = thresholdFor(queue, t);
  const out: CaseListRow[] = [];
  for (const r of all) {
    if (!inQueue(queue, r)) continue;
    const ref = ageingReference(queue, r);
    if (threshold === null) {
      out.push({ ...r, days_pending: null, is_overdue: false });
    } else {
      const days = ref === null ? null : daysBetween(day, ref);
      out.push({ ...r, days_pending: days, is_overdue: days === null ? false : days > threshold });
    }
  }
  return out;
}

export const AGEING_QUEUES = ['vakalatnama_pending', 'jawabdawa_to_send', 'jawabdawa_pending', 'registration_pending'] as const;
