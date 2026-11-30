import { LABELS, type CaseListItem, type CaseStateSnapshot } from '@cms/shared';
import type { Tone } from '@/theme';

export interface StatusChip {
  key: string;
  label: string;
  tone: Tone;
}

type StatusFields = Pick<CaseListItem, 'lifecycle' | 'vakalatnama_status' | 'jawabdawa_stage' | 'registration_status' | 'close_reason' | 'archive_reason'>;

/** Compact status chips for a case row / header. */
export function statusChips(c: StatusFields): StatusChip[] {
  const out: StatusChip[] = [];
  const lifecycleTone: Record<string, Tone> = { allocated: 'primary', registration_pending: 'info', closed: 'neutral', archived: 'neutral' };
  let lifecycle: string = LABELS.lifecycle[c.lifecycle];
  if (c.lifecycle === 'closed' && c.close_reason) lifecycle += ` · ${LABELS.closeReason[c.close_reason]}`;
  if (c.lifecycle === 'archived' && c.archive_reason) lifecycle += ` · ${LABELS.archiveReason[c.archive_reason]}`;
  out.push({ key: 'lifecycle', label: lifecycle, tone: lifecycleTone[c.lifecycle] ?? 'neutral' });

  if (c.lifecycle === 'allocated') {
    out.push({
      key: 'vak',
      label: `Vakalatnama: ${LABELS.vakalatnama[c.vakalatnama_status]}`,
      tone: c.vakalatnama_status === 'received' ? 'success' : 'warning',
    });
    const jTone: Record<string, Tone> = { pending_preparation: 'warning', prepared: 'info', sent_to_company: 'info', signed_received: 'success' };
    out.push({ key: 'jaw', label: `Jawabdawa: ${LABELS.jawabdawa[c.jawabdawa_stage]}`, tone: jTone[c.jawabdawa_stage] ?? 'neutral' });
  }
  if (c.lifecycle === 'registration_pending' || (c.registration_status !== 'not_sent' && c.lifecycle !== 'allocated')) {
    out.push({
      key: 'reg',
      label: LABELS.registration[c.registration_status],
      tone: c.registration_status === 'received_awaiting_decision' ? 'warning' : 'info',
    });
  }
  return out;
}

export function snapshotOf(c: CaseStateSnapshot): CaseStateSnapshot {
  return {
    lifecycle: c.lifecycle,
    previous_lifecycle: c.previous_lifecycle,
    vakalatnama_status: c.vakalatnama_status,
    jawabdawa_stage: c.jawabdawa_stage,
    registration_status: c.registration_status,
  };
}

export function daysLabel(days: number | null | undefined): string | null {
  if (days == null) return null;
  if (days <= 0) return 'Today';
  return days === 1 ? '1 day' : `${days} days`;
}

type StageFields = Pick<CaseListItem, 'lifecycle' | 'vakalatnama_status' | 'jawabdawa_stage' | 'registration_status' | 'close_reason' | 'archive_reason'>;

/** "Current stage" in plain words for the case header. */
export function currentStageText(c: StageFields): string {
  if (c.lifecycle === 'closed') return `Closed${c.close_reason ? ` (${LABELS.closeReason[c.close_reason]})` : ''}. Restore it to continue work.`;
  if (c.lifecycle === 'archived') return `Archived${c.archive_reason ? ` (${LABELS.archiveReason[c.archive_reason]})` : ''}. Restore it to continue work.`;
  if (c.lifecycle === 'registration_pending') {
    if (c.registration_status === 'sent') return 'Sent for registration. Waiting for the registered copy.';
    if (c.registration_status === 'received_awaiting_decision') return 'Registered copy received. Decide what happens next.';
    return 'Registration pending.';
  }
  if (c.vakalatnama_status !== 'received') return 'Waiting for the signed Vakalatnama.';
  switch (c.jawabdawa_stage) {
    case 'pending_preparation':
      return 'Vakalatnama received. Jawabdawa to be prepared.';
    case 'prepared':
      return 'Jawabdawa prepared. Send it to the company.';
    case 'sent_to_company':
      return 'Jawabdawa sent to the company. Waiting for the signed copy.';
    default:
      return 'Signed Jawabdawa received. Nothing pending.';
  }
}
