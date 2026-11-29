import { describe, expect, it } from 'vitest';
import { CASE_ACTIONS, QUEUE_VIEWS, type CaseAction } from '@cms/shared';
import { buildActionCall, createCase, duplicateCaseCodes, getCase, listQueue, performAction, updateCase, type CaseActionInputMap } from '../cases';
import { CmsError } from '../errors';
import { createMockClient } from './mockClient';

const CASE = '11111111-1111-4111-8111-111111111111';
const COMPANY = '22222222-2222-4222-8222-222222222222';
const AT = '2026-11-20T10:00:00+05:30';

const cases: { action: CaseAction; input: unknown; rpc: string; args: Record<string, unknown> }[] = [
  {
    action: 'mark_vakalatnama_received',
    input: { at: AT, courier_name: 'DTDC', courier_ref: 'X1', remarks: 'ok' },
    rpc: 'mark_vakalatnama_received',
    args: { p_case_id: CASE, p_at: AT, p_courier_name: 'DTDC', p_courier_ref: 'X1', p_remarks: 'ok' },
  },
  { action: 'mark_jawabdawa_prepared', input: { at: AT }, rpc: 'mark_jawabdawa_prepared', args: { p_case_id: CASE, p_at: AT, p_remarks: null } },
  {
    action: 'mark_jawabdawa_sent',
    input: { courier_name: 'BlueDart', courier_ref: '' },
    rpc: 'mark_jawabdawa_sent',
    args: { p_case_id: CASE, p_courier_name: 'BlueDart', p_courier_ref: null, p_remarks: null },
  },
  {
    action: 'mark_jawabdawa_received',
    input: { at: AT, courier_name: 'Speed Post', courier_ref: 'EE1', remarks: 'signed' },
    rpc: 'mark_jawabdawa_received',
    args: { p_case_id: CASE, p_at: AT, p_courier_name: 'Speed Post', p_courier_ref: 'EE1', p_remarks: 'signed' },
  },
  { action: 'send_for_registration', input: { remarks: 'r' }, rpc: 'send_for_registration', args: { p_case_id: CASE, p_remarks: 'r' } },
  { action: 'mark_registration_received', input: { at: AT }, rpc: 'mark_registration_received', args: { p_case_id: CASE, p_at: AT, p_remarks: null } },
  { action: 'transfer_to_allocated', input: { remarks: 'go' }, rpc: 'transfer_to_allocated', args: { p_case_id: CASE, p_remarks: 'go' } },
  { action: 'assign_to_other_advocate', input: { reason: 'conflict' }, rpc: 'assign_to_other_advocate', args: { p_case_id: CASE, p_reason: 'conflict' } },
  {
    action: 'archive_case',
    input: { reason: 'no_longer_required', note: 'n' },
    rpc: 'archive_case',
    args: { p_case_id: CASE, p_reason: 'no_longer_required', p_note: 'n' },
  },
  { action: 'close_case', input: { reason: 'settled' }, rpc: 'close_case', args: { p_case_id: CASE, p_reason: 'settled', p_note: null } },
  { action: 'restore_case', input: { note: 'back' }, rpc: 'restore_case', args: { p_case_id: CASE, p_note: 'back' } },
];

describe('performAction', () => {
  it('covers every CaseAction', () => {
    expect(new Set(cases.map((c) => c.action))).toEqual(new Set(CASE_ACTIONS));
  });

  it.each(cases)('$action → rpc $rpc with exact p_ params', async ({ action, input, rpc, args }) => {
    const { client, calls } = createMockClient();
    await performAction(client, CASE, action, input as CaseActionInputMap[typeof action]);
    expect(calls.rpc).toEqual([{ name: rpc, args }]);
  });

  it('omits p_at when not given so the DB default (now()) applies', () => {
    const call = buildActionCall(CASE, 'mark_vakalatnama_received', {});
    expect(call.args).not.toHaveProperty('p_at');
  });

  it('rejects close/archive without a valid reason before calling the RPC', async () => {
    const { client, calls } = createMockClient();
    await expect(performAction(client, CASE, 'close_case')).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(performAction(client, CASE, 'archive_case', { reason: 'bogus' as never })).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(calls.rpc).toHaveLength(0);
  });

  it('rejects a non-ISO `at`', async () => {
    const { client } = createMockClient();
    await expect(performAction(client, CASE, 'mark_jawabdawa_prepared', { at: '20/11/2026' })).rejects.toBeInstanceOf(CmsError);
  });

  it('maps INVALID_TRANSITION raised by the RPC', async () => {
    const { client } = createMockClient({
      rpc: () => ({ data: null, error: { code: 'P0001', message: 'INVALID_TRANSITION: vakalatnama already received', details: null, hint: null } }),
    });
    const err = await performAction(client, CASE, 'mark_vakalatnama_received', {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CmsError);
    expect(err).toMatchObject({ code: 'INVALID_TRANSITION', detail: 'vakalatnama already received' });
  });
});

describe('createCase', () => {
  const valid = {
    company_id: COMPANY,
    appointment_date: '2026-11-01',
    case_title: 'Ram vs Shyam',
    claimant_name: 'Ram',
    vehicle_reg_no: 'up 32 ab 1234',
  };

  it('rejects missing mandatory fields without calling the RPC', async () => {
    const { client, calls } = createMockClient();
    const err = (await createCase(client, { case: { company_id: '', appointment_date: '', case_title: '', claimant_name: '' } }).catch(
      (e: unknown) => e,
    )) as CmsError;
    expect(err).toBeInstanceOf(CmsError);
    expect(err.code).toBe('VALIDATION');
    expect(Object.keys(err.fieldErrors ?? {})).toEqual(
      expect.arrayContaining(['company_id', 'appointment_date', 'case_title', 'claimant_name']),
    );
    expect(calls.rpc).toHaveLength(0);
  });

  it('calls create_case with parsed p_case and flags', async () => {
    const { client, calls } = createMockClient({
      rpc: () => ({ data: { status: 'created', case_id: CASE, case_code: 'CMS-2026-00001' }, error: null }),
    });
    const res = await createCase(client, { case: valid, needs_registration: true });
    expect(res).toEqual({ status: 'created', case_id: CASE, case_code: 'CMS-2026-00001' });
    expect(calls.rpc[0]?.name).toBe('create_case');
    expect(calls.rpc[0]?.args.p_needs_registration).toBe(true);
    expect(calls.rpc[0]?.args.p_allow_duplicate).toBe(false);
    expect((calls.rpc[0]?.args.p_case as Record<string, unknown>).vehicle_reg_no).toBe('UP32AB1234');
  });

  it('passes a duplicate result through (not an error)', async () => {
    const dup = { status: 'duplicate', duplicates: [{ id: CASE, case_code: 'CMS-2026-00001', case_title: 'X', match: 'claim_number' }] };
    const { client } = createMockClient({ rpc: () => ({ data: dup, error: null }) });
    await expect(createCase(client, { case: valid })).resolves.toEqual(dup);
  });
});

describe('updateCase', () => {
  it('sends only provided keys', async () => {
    const { client, calls } = createMockClient();
    await updateCase(client, CASE, { case_title: 'New title', remarks: '' });
    expect(calls.rpc).toEqual([{ name: 'update_case', args: { p_case_id: CASE, p_patch: { case_title: 'New title', remarks: null } } }]);
  });
  it('is a no-op for an empty patch', async () => {
    const { client, calls } = createMockClient();
    await updateCase(client, CASE, {});
    expect(calls.rpc).toHaveLength(0);
  });
  it('passes p_allow_duplicate only when allowDuplicate is set', async () => {
    const { client, calls } = createMockClient();
    await updateCase(client, CASE, { claim_number: 'CLM-1' }, { allowDuplicate: true });
    expect(calls.rpc).toEqual([{ name: 'update_case', args: { p_case_id: CASE, p_patch: { claim_number: 'CLM-1' }, p_allow_duplicate: true } }]);
  });
  it('raises DUPLICATE with the matching case codes', async () => {
    const { client } = createMockClient({
      rpc: () => ({ data: null, error: { code: 'P0001', message: 'DUPLICATE: CMS-2026-00012, CMS-2026-00031' } }),
    });
    const err = await updateCase(client, CASE, { claim_number: 'CLM-1' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CmsError);
    expect((err as CmsError).code).toBe('DUPLICATE');
    expect(duplicateCaseCodes(err as CmsError)).toEqual(['CMS-2026-00012', 'CMS-2026-00031']);
  });
});

describe('assign_to_other_advocate reason', () => {
  it.each([undefined, {}, { reason: '' }, { reason: '  ab ' }])('requires a reason of at least 3 characters (%j)', async (input) => {
    const { client, calls } = createMockClient();
    await expect(performAction(client, CASE, 'assign_to_other_advocate', input as never)).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(calls.rpc).toHaveLength(0);
  });
});

describe('listQueue / getCase', () => {
  it('reads the queue view with exact count and range pagination', async () => {
    const { client, calls } = createMockClient({ from: () => ({ data: [], error: null, count: 51 }) });
    const res = await listQueue(client, 'vakalatnama_pending', { page: 3, pageSize: 25, filters: { company_id: COMPANY }, search: 'ram, (x)' });
    const call = calls.from[0]!;
    expect(call.table).toBe(QUEUE_VIEWS.vakalatnama_pending);
    expect(call.chain[0]).toEqual({ method: 'select', args: ['*', { count: 'exact' }] });
    expect(call.chain).toContainEqual({ method: 'eq', args: ['company_id', COMPANY] });
    expect(call.chain.at(-1)).toEqual({ method: 'range', args: [50, 74] });
    const or = call.chain.find((c) => c.method === 'or');
    expect(String(or?.args[0])).toContain('case_title.ilike.%ram x%');
    expect(res).toMatchObject({ total: 51, page: 3, pageSize: 25, pageCount: 3 });
  });

  it('getCase embeds company + tracking rows and maps missing to NOT_FOUND', async () => {
    const { client, calls } = createMockClient({ from: () => ({ data: null, error: null }) });
    await expect(getCase(client, CASE)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const sel = String(calls.from[0]?.chain[0]?.args[0]);
    expect(sel).toContain('company:companies(*)');
    expect(sel).toContain('vakalatnama:vakalatnama_tracking(*)');
    expect(sel).toContain('jawabdawa:jawabdawa_tracking(*)');
    expect(sel).toContain('registration:registration_tracking(*)');
  });
});
