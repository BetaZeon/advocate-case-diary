import { buildActionCall } from '@cms/api/core';
import { CASE_ACTIONS, type CaseStateSnapshot } from '@cms/shared';
import { ActionFormError, actionFields, buildActionInput, dateToAt, localIsoDate, primaryActionFor } from '../actionForm';

const TODAY = '2025-06-15';
const CASE = '11111111-1111-4111-8111-111111111111';

describe('dateToAt', () => {
  it('maps empty/today to undefined (server now()), past dates to noon IST, rejects future', () => {
    expect(dateToAt(null, TODAY)).toBeUndefined();
    expect(dateToAt('', TODAY)).toBeUndefined();
    expect(dateToAt(TODAY, TODAY)).toBeUndefined();
    expect(dateToAt('2025-06-01', TODAY)).toBe('2025-06-01T12:00:00+05:30');
    expect(() => dateToAt('2025-06-16', TODAY)).toThrow(ActionFormError);
    expect(() => dateToAt('15/06/2025', TODAY)).toThrow('valid date');
  });

  it('localIsoDate formats a local date', () => {
    expect(localIsoDate(new Date(2025, 0, 5))).toBe('2025-01-05');
  });
});

describe('buildActionInput → performAction RPC args', () => {
  it('courier actions map date, courier name/ref and remarks', () => {
    const input = buildActionInput(
      'mark_jawabdawa_sent',
      { date: '2025-06-10', courierName: ' DTDC ', courierRef: 'D123', remarks: ' sent by speed post ' },
      TODAY,
    );
    expect(input).toEqual({ at: '2025-06-10T12:00:00+05:30', courier_name: 'DTDC', courier_ref: 'D123', remarks: 'sent by speed post' });
    expect(buildActionCall(CASE, 'mark_jawabdawa_sent', input)).toEqual({
      name: 'mark_jawabdawa_sent',
      args: { p_case_id: CASE, p_at: '2025-06-10T12:00:00+05:30', p_courier_name: 'DTDC', p_courier_ref: 'D123', p_remarks: 'sent by speed post' },
    });
  });

  it('omits blank optional fields so DB defaults apply', () => {
    const input = buildActionInput('mark_vakalatnama_received', { date: TODAY, courierName: '  ', remarks: '' }, TODAY);
    expect(input).toEqual({});
    // (the api's zod schemas normalise absent optional text to null → RPC default-equivalent)
    expect(buildActionCall(CASE, 'mark_vakalatnama_received', input)).toEqual({
      name: 'mark_vakalatnama_received',
      args: { p_case_id: CASE, p_courier_name: null, p_courier_ref: null, p_remarks: null },
    });
  });

  it('simple dated actions ignore courier fields', () => {
    const input = buildActionInput('send_for_registration', { date: '2025-05-01', courierName: 'X', remarks: 'r' }, TODAY);
    expect(input).toEqual({ at: '2025-05-01T12:00:00+05:30', remarks: 'r' });
    expect(buildActionCall(CASE, 'send_for_registration', input).args).toEqual({ p_case_id: CASE, p_at: '2025-05-01T12:00:00+05:30', p_remarks: 'r' });
  });

  it('close / archive require a valid reason and map remarks to note', () => {
    expect(() => buildActionInput('close_case', { remarks: 'x' }, TODAY)).toThrow('Select a reason');
    expect(() => buildActionInput('archive_case', { reason: 'disposed' }, TODAY)).toThrow('Select a reason');
    const close = buildActionInput('close_case', { reason: 'settled', remarks: 'Lok Adalat' }, TODAY);
    expect(buildActionCall(CASE, 'close_case', close)).toEqual({ name: 'close_case', args: { p_case_id: CASE, p_reason: 'settled', p_note: 'Lok Adalat' } });
    const archive = buildActionInput('archive_case', { reason: 'no_longer_required' }, TODAY);
    expect(buildActionCall(CASE, 'archive_case', archive).args).toEqual({ p_case_id: CASE, p_reason: 'no_longer_required', p_note: null });
  });

  it('assign / transfer / restore map remarks to the right parameter', () => {
    expect(buildActionCall(CASE, 'assign_to_other_advocate', buildActionInput('assign_to_other_advocate', { remarks: 'conflict' }, TODAY)).args).toEqual({
      p_case_id: CASE,
      p_reason: 'conflict',
    });
    expect(buildActionCall(CASE, 'transfer_to_allocated', buildActionInput('transfer_to_allocated', { remarks: 'ok' }, TODAY)).args).toEqual({
      p_case_id: CASE,
      p_remarks: 'ok',
    });
    expect(buildActionCall(CASE, 'restore_case', buildActionInput('restore_case', { remarks: 'reopened' }, TODAY)).args).toEqual({
      p_case_id: CASE,
      p_note: 'reopened',
    });
  });

  it('assign_to_other_advocate requires a reason of at least 3 characters', () => {
    expect(() => buildActionInput('assign_to_other_advocate', {}, TODAY)).toThrow(ActionFormError);
    expect(() => buildActionInput('assign_to_other_advocate', { remarks: ' ab ' }, TODAY)).toThrow('at least 3');
    expect(actionFields('assign_to_other_advocate').remarksRequired).toBe(true);
    expect(actionFields('transfer_to_allocated').remarksRequired).toBe(false);
  });

  it('every action has a field config and produces an input accepted by buildActionCall', () => {
    for (const a of CASE_ACTIONS) {
      const f = actionFields(a);
      const values = { reason: f.reason === 'close' ? 'disposed' : f.reason === 'archive' ? 'other' : null, remarks: 'reason text' };
      expect(() => buildActionCall(CASE, a, buildActionInput(a, values, TODAY) as never)).not.toThrow();
    }
  });
});

describe('primaryActionFor', () => {
  const base: CaseStateSnapshot = {
    lifecycle: 'allocated',
    previous_lifecycle: null,
    vakalatnama_status: 'pending_receipt',
    jawabdawa_stage: 'pending_preparation',
    registration_status: 'not_sent',
  };
  it('picks the queue action allowed by the state', () => {
    expect(primaryActionFor('vakalatnama_pending', base)).toBe('mark_vakalatnama_received');
    expect(primaryActionFor('jawabdawa_to_send', base)).toBe('mark_jawabdawa_sent');
    expect(primaryActionFor('jawabdawa_pending', { ...base, jawabdawa_stage: 'sent_to_company' })).toBe('mark_jawabdawa_received');
    const reg = { ...base, lifecycle: 'registration_pending' as const };
    expect(primaryActionFor('registration_pending', { ...reg, registration_status: 'sent' })).toBe('mark_registration_received');
    expect(primaryActionFor('registration_pending', { ...reg, registration_status: 'received_awaiting_decision' })).toBe('transfer_to_allocated');
    expect(primaryActionFor('archived', { ...base, lifecycle: 'closed' })).toBe('restore_case');
    expect(primaryActionFor('jawabdawa_pending', base)).toBeNull();
  });
});
