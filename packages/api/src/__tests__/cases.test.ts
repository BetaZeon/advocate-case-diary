import { describe, expect, it } from 'vitest';
import { CASE_ACTIONS, type CaseAction } from '@cms/shared';
import {
  buildActionCall,
  createCase,
  duplicateCaseCodes,
  getActivity,
  getCase,
  listQueue,
  performAction,
  searchCases,
  updateCase,
  type CaseActionInputMap,
} from '../cases';
import { CmsError } from '../errors';
import { createMockClient, engineError } from './mockClient';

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

  it.each(cases)('$action → engine $rpc with exact p_ args', async ({ action, input, rpc, args }) => {
    const { client, calls } = createMockClient();
    await performAction(client, CASE, action, input as CaseActionInputMap[typeof action]);
    expect(calls.call).toEqual([{ method: rpc, args }]);
  });

  it('omits p_at when not given so the engine default (now) applies', () => {
    const call = buildActionCall(CASE, 'mark_vakalatnama_received', {});
    expect(call.args).not.toHaveProperty('p_at');
  });

  it('rejects close/archive without a valid reason before calling the engine', async () => {
    const { client, calls } = createMockClient();
    await expect(performAction(client, CASE, 'close_case')).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(performAction(client, CASE, 'archive_case', { reason: 'bogus' as never })).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(calls.call).toHaveLength(0);
  });

  it('rejects a non-ISO `at`', async () => {
    const { client } = createMockClient();
    await expect(performAction(client, CASE, 'mark_jawabdawa_prepared', { at: '20/11/2026' })).rejects.toBeInstanceOf(CmsError);
  });

  it('rejects unknown actions', () => {
    expect(() => buildActionCall(CASE, 'nope' as CaseAction)).toThrow(CmsError);
  });

  it('maps INVALID_TRANSITION thrown by the engine (same code/message/detail)', async () => {
    const { client } = createMockClient({
      call: () => {
        throw engineError('INVALID_TRANSITION', 'vakalatnama already received');
      },
    });
    const err = await performAction(client, CASE, 'mark_vakalatnama_received', {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CmsError);
    expect(err).toMatchObject({ code: 'INVALID_TRANSITION', message: 'vakalatnama already received', detail: 'vakalatnama already received' });
  });
});

describe.each(['assign_to_other_advocate'] as const)('%s reason', (action) => {
  it.each([undefined, {}, { reason: '' }, { reason: '  ab ' }])('requires a reason of at least 3 characters (%j)', async (input) => {
    const { client, calls } = createMockClient();
    await expect(performAction(client, CASE, action, input as never)).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(calls.call).toHaveLength(0);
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

  it('rejects missing mandatory fields without calling the engine', async () => {
    const { client, calls } = createMockClient();
    const err = (await createCase(client, { case: { company_id: '', appointment_date: '', case_title: '', claimant_name: '' } }).catch(
      (e: unknown) => e,
    )) as CmsError;
    expect(err).toBeInstanceOf(CmsError);
    expect(err.code).toBe('VALIDATION');
    expect(Object.keys(err.fieldErrors ?? {})).toEqual(expect.arrayContaining(['company_id', 'appointment_date', 'case_title', 'claimant_name']));
    expect(calls.call).toHaveLength(0);
  });

  it('calls create_case with parsed p_case and flags', async () => {
    const { client, calls } = createMockClient({ call: () => ({ status: 'created', case_id: CASE, case_code: 'CMS-2026-00001' }) });
    const res = await createCase(client, { case: valid, needs_registration: true });
    expect(res).toEqual({ status: 'created', case_id: CASE, case_code: 'CMS-2026-00001' });
    expect(calls.call[0]?.method).toBe('create_case');
    expect(calls.call[0]?.args.p_needs_registration).toBe(true);
    expect(calls.call[0]?.args.p_allow_duplicate).toBe(false);
    expect((calls.call[0]?.args.p_case as Record<string, unknown>).vehicle_reg_no).toBe('UP32AB1234');
  });

  it('passes a duplicate result through (not an error)', async () => {
    const dup = { status: 'duplicate', duplicates: [{ id: CASE, case_code: 'CMS-2026-00001', case_title: 'X', match: 'claim_number' }] };
    const { client } = createMockClient({ call: () => dup });
    await expect(createCase(client, { case: valid })).resolves.toEqual(dup);
  });

  it('forwards allow_duplicate', async () => {
    const { client, calls } = createMockClient({ call: () => ({ status: 'created', case_id: CASE, case_code: 'CMS-2026-00002' }) });
    await createCase(client, { case: valid, allow_duplicate: true });
    expect(calls.call[0]?.args.p_allow_duplicate).toBe(true);
  });
});

describe('updateCase', () => {
  it('sends only provided keys', async () => {
    const { client, calls } = createMockClient();
    await updateCase(client, CASE, { case_title: 'New title', remarks: '' });
    expect(calls.call).toEqual([{ method: 'update_case', args: { p_case_id: CASE, p_patch: { case_title: 'New title', remarks: null } } }]);
  });
  it('is a no-op for an empty patch', async () => {
    const { client, calls } = createMockClient();
    await updateCase(client, CASE, {});
    expect(calls.call).toHaveLength(0);
  });
  it('passes p_allow_duplicate only when allowDuplicate is set', async () => {
    const { client, calls } = createMockClient();
    await updateCase(client, CASE, { claim_number: 'CLM-1' }, { allowDuplicate: true });
    expect(calls.call).toEqual([{ method: 'update_case', args: { p_case_id: CASE, p_patch: { claim_number: 'CLM-1' }, p_allow_duplicate: true } }]);
  });
  it('validates the patch', async () => {
    const { client, calls } = createMockClient();
    await expect(updateCase(client, CASE, { appointment_date: 'yesterday' })).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(calls.call).toHaveLength(0);
  });
  it('raises DUPLICATE with the matching case codes', async () => {
    const { client } = createMockClient({
      call: () => {
        throw engineError('DUPLICATE', 'CMS-2026-00012, CMS-2026-00031');
      },
    });
    const err = await updateCase(client, CASE, { claim_number: 'CLM-1' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CmsError);
    expect((err as CmsError).code).toBe('DUPLICATE');
    expect(duplicateCaseCodes(err as CmsError)).toEqual(['CMS-2026-00012', 'CMS-2026-00031']);
  });
});

describe('duplicateCaseCodes', () => {
  it('reads codes from detail, falling back to message', () => {
    expect(duplicateCaseCodes(new CmsError('DUPLICATE', 'Duplicate', { detail: 'CMS-2026-00001,CMS-2026-00001' }))).toEqual(['CMS-2026-00001']);
    expect(duplicateCaseCodes({ code: 'DUPLICATE', detail: 'x', message: 'Matches CMS-2025-00009' })).toEqual(['CMS-2025-00009']);
    expect(duplicateCaseCodes(new CmsError('VALIDATION', 'CMS-2026-00001'))).toEqual([]);
    expect(duplicateCaseCodes(null)).toEqual([]);
  });
});

describe('listQueue / searchCases / getCase / getActivity', () => {
  it('maps params to list_queue args', async () => {
    const paged = { rows: [], total: 51, page: 3, pageSize: 25, pageCount: 3 };
    const { client, calls } = createMockClient({ call: () => paged });
    const res = await listQueue(client, 'vakalatnama_pending', {
      page: 3,
      pageSize: 25,
      filters: { company_id: COMPANY },
      search: '  ram  ',
      sort: { column: 'case_code', ascending: true },
    });
    expect(calls.call).toEqual([
      {
        method: 'list_queue',
        args: {
          queue: 'vakalatnama_pending',
          page: 3,
          page_size: 25,
          filters: { company_id: COMPANY },
          search: 'ram',
          sort: { column: 'case_code', ascending: true },
        },
      },
    ]);
    expect(res).toBe(paged);
  });

  it('clamps paging and drops empty search/filters', async () => {
    const { client, calls } = createMockClient({ call: () => ({ rows: [], total: 0, page: 1, pageSize: 200, pageCount: 1 }) });
    await listQueue(client, 'all', { page: 0, pageSize: 9999, search: '  ', filters: {} });
    expect(calls.call[0]?.args).toEqual({ queue: 'all', page: 1, page_size: 200 });
  });

  it('rejects an unknown queue', async () => {
    const { client, calls } = createMockClient();
    await expect(listQueue(client, 'bogus' as never)).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(calls.call).toHaveLength(0);
  });

  it('searchCases uses p_ args and strips total_count', async () => {
    const row = { id: CASE, case_code: 'CMS-2026-00001', total_count: 30 };
    const { client, calls } = createMockClient({ call: () => [row] });
    const res = await searchCases(client, { query: ' ram ', page: 2, pageSize: 10 });
    expect(calls.call[0]).toEqual({ method: 'search_cases', args: { p_query: 'ram', p_filters: {}, p_limit: 10, p_offset: 10 } });
    expect(res).toEqual({ rows: [{ id: CASE, case_code: 'CMS-2026-00001' }], total: 30, page: 2, pageSize: 10, pageCount: 3 });
  });

  it('getCase → get_case; NOT_FOUND passes through', async () => {
    const { client, calls } = createMockClient({
      call: () => {
        throw engineError('NOT_FOUND', 'Case not found.');
      },
    });
    await expect(getCase(client, CASE)).rejects.toMatchObject({ code: 'NOT_FOUND', message: 'Case not found.' });
    expect(calls.call).toEqual([{ method: 'get_case', args: { id: CASE } }]);
  });

  it('getActivity → get_activity with clamped limit', async () => {
    const { client, calls } = createMockClient({ call: () => [] });
    await getActivity(client, CASE);
    await getActivity(client, CASE, { limit: 5000 });
    expect(calls.call.map((c) => c.args)).toEqual([{ case_id: CASE }, { case_id: CASE, limit: 1000 }]);
  });
});
