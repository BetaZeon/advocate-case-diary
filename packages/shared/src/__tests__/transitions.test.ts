import { describe, expect, it } from 'vitest';
import { availableActions, canPerform, QUEUES, type CaseStateSnapshot } from '../transitions';

const fresh: CaseStateSnapshot = {
  lifecycle: 'allocated',
  previous_lifecycle: null,
  vakalatnama_status: 'pending_receipt',
  jawabdawa_stage: 'pending_preparation',
  registration_status: 'not_sent',
};

describe('state machine', () => {
  it('new allocated case is in vakalatnama pending and jawabdawa to-send, not jawabdawa pending', () => {
    expect(QUEUES.vakalatnama_pending(fresh)).toBe(true);
    expect(QUEUES.jawabdawa_to_send(fresh)).toBe(true);
    expect(QUEUES.jawabdawa_pending(fresh)).toBe(false);
  });

  it('jawabdawa sent moves to pending queue', () => {
    const s = { ...fresh, jawabdawa_stage: 'sent_to_company' as const };
    expect(QUEUES.jawabdawa_to_send(s)).toBe(false);
    expect(QUEUES.jawabdawa_pending(s)).toBe(true);
    expect(canPerform('mark_jawabdawa_received', s)).toBe(true);
  });

  it('registration-pending case is excluded from document queues', () => {
    const s = { ...fresh, lifecycle: 'registration_pending' as const, registration_status: 'sent' as const };
    expect(QUEUES.vakalatnama_pending(s)).toBe(false);
    expect(QUEUES.jawabdawa_to_send(s)).toBe(false);
    expect(availableActions(s)).toEqual(['mark_registration_received', 'archive_case']);
  });

  it('decision actions only after registered case received', () => {
    const s = { ...fresh, lifecycle: 'registration_pending' as const, registration_status: 'received_awaiting_decision' as const };
    expect(canPerform('transfer_to_allocated', s)).toBe(true);
    expect(canPerform('assign_to_other_advocate', s)).toBe(true);
  });

  it('archived case can only be restored', () => {
    const s = { ...fresh, lifecycle: 'archived' as const, previous_lifecycle: 'allocated' as const };
    expect(availableActions(s)).toEqual(['restore_case']);
  });
});
