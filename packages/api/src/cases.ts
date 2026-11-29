import { z } from 'zod';
import {
  QUEUE_VIEWS,
  archiveCaseSchema,
  assignOtherSchema,
  caseUpdateSchema,
  closeCaseSchema,
  courierActionSchema,
  createCaseSchema,
  simpleActionSchema,
  type CaseAction,
  type CaseActivity,
  type CaseFilters,
  type CaseInput,
  type CaseListItem,
  type CaseRow,
  type Company,
  type CreateCaseResult,
  type JawabdawaTracking,
  type QueueKey,
  type RegistrationTracking,
  type RpcContract,
  type RpcName,
  type SearchResultRow,
  type VakalatnamaTracking,
} from '@cms/shared';
import type { CmsClient } from './client';
import { CmsError, parseOrThrow } from './errors';
import { callRpc, compact, db, pageRange, run, sanitizeSearch, type Paged } from './internal';

// ---------------------------------------------------------------- lists / queues

export type QueueName = QueueKey | 'all';
export type CaseSortColumn = keyof CaseListItem;

export interface CaseListParams {
  /** 1-based page number. Default 1. */
  page?: number;
  /** Default 25, max 200. */
  pageSize?: number;
  sort?: { column: CaseSortColumn; ascending?: boolean };
  filters?: CaseFilters;
  /** Free text matched (ilike) against code, number, title, claimant, opposite party, company, ref no, claim no, vehicle. */
  search?: string;
}

const SEARCH_COLUMNS: CaseSortColumn[] = [
  'case_code',
  'case_number',
  'case_title',
  'claimant_name',
  'opposite_party_name',
  'company_name',
  'appointment_ref_no',
  'claim_number',
  'vehicle_reg_no',
];

function nextDay(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** Paginated rows of a queue view (`QUEUE_VIEWS`) — exact total via `count: 'exact'`. */
export async function listQueue(client: CmsClient, queue: QueueName, params: CaseListParams = {}): Promise<Paged<CaseListItem>> {
  const view = QUEUE_VIEWS[queue];
  if (!view) throw new CmsError('VALIDATION', `Unknown queue: ${String(queue)}`);
  const { from, to, page, pageSize } = pageRange(params.page, params.pageSize);
  let q = db(client).from(view).select('*', { count: 'exact' });

  const f = params.filters ?? {};
  if (f.company_id) q = q.eq('company_id', f.company_id);
  if (f.lifecycle?.length) q = q.in('lifecycle', f.lifecycle);
  if (f.vakalatnama_status) q = q.eq('vakalatnama_status', f.vakalatnama_status);
  if (f.jawabdawa_stage) q = q.eq('jawabdawa_stage', f.jawabdawa_stage);
  if (f.registration_status) q = q.eq('registration_status', f.registration_status);
  if (f.appointment_from) q = q.gte('appointment_date', f.appointment_from);
  if (f.appointment_to) q = q.lte('appointment_date', f.appointment_to);
  // created_at filters are IST calendar dates (same as search_cases)
  if (f.created_from) q = q.gte('created_at', `${f.created_from}T00:00:00+05:30`);
  if (f.created_to) q = q.lt('created_at', `${nextDay(f.created_to)}T00:00:00+05:30`);

  const s = params.search ? sanitizeSearch(params.search) : '';
  if (s) q = q.or(SEARCH_COLUMNS.map((c) => `${c}.ilike.%${s}%`).join(','));

  const sort = params.sort ?? { column: 'last_updated_at', ascending: false };
  q = q.order(sort.column, { ascending: sort.ascending ?? false, nullsFirst: false });
  if (sort.column !== 'id') q = q.order('id', { ascending: true }); // stable paging

  const { data, count } = await run<CaseListItem[]>(q.range(from, to));
  const total = count ?? 0;
  return { rows: data ?? [], total, page, pageSize, pageCount: Math.max(1, Math.ceil(total / pageSize)) };
}

export interface SearchCasesParams {
  query?: string;
  filters?: CaseFilters;
  page?: number;
  pageSize?: number;
}

/** Full-text-ish global search via rpc `search_cases`. */
export async function searchCases(client: CmsClient, params: SearchCasesParams = {}): Promise<Paged<CaseListItem>> {
  const { from, page, pageSize } = pageRange(params.page, params.pageSize);
  const rows = await callRpc(client, 'search_cases', {
    p_query: params.query?.trim() || null,
    p_filters: (params.filters ?? {}) as Record<string, unknown>,
    p_limit: pageSize,
    p_offset: from,
  });
  const list: SearchResultRow[] = rows ?? [];
  const total = list[0]?.total_count ?? 0;
  const items: CaseListItem[] = list.map(({ total_count: _t, ...rest }) => rest);
  return { rows: items, total, page, pageSize, pageCount: Math.max(1, Math.ceil(total / pageSize)) };
}

// ---------------------------------------------------------------- detail

export type CaseDetail = CaseRow & {
  company: Company;
  vakalatnama: VakalatnamaTracking;
  jawabdawa: JawabdawaTracking;
  registration: RegistrationTracking;
};

export const CASE_DETAIL_SELECT =
  '*, company:companies(*), vakalatnama:vakalatnama_tracking(*), jawabdawa:jawabdawa_tracking(*), registration:registration_tracking(*)';

function one<T>(v: T | T[] | null | undefined): T {
  return (Array.isArray(v) ? v[0] : v) as T;
}

export async function getCase(client: CmsClient, id: string): Promise<CaseDetail> {
  const { data } = await run<(CaseDetail & Record<string, unknown>) | null>(
    db(client).from('cases').select(CASE_DETAIL_SELECT).eq('id', id).maybeSingle(),
  );
  if (!data) throw new CmsError('NOT_FOUND', 'Case not found.');
  // PostgREST returns 1:1 embeds as objects; normalise defensively in case of array shape.
  return {
    ...data,
    company: one(data.company),
    vakalatnama: one(data.vakalatnama),
    jawabdawa: one(data.jawabdawa),
    registration: one(data.registration),
  };
}

// ---------------------------------------------------------------- create / update

export type CreateCaseInput = z.input<typeof createCaseSchema>;
export type CaseUpdateInput = Partial<CaseInput>;

/**
 * Validates and calls rpc `create_case`. Returns `{status:'duplicate', duplicates}` (not an error) when
 * appointment_ref_no / claim_number match an existing case and `allow_duplicate` is false — the UI should
 * show the matches and re-submit with `allow_duplicate: true` if the advocate confirms.
 */
export async function createCase(client: CmsClient, input: CreateCaseInput): Promise<CreateCaseResult> {
  const parsed = parseOrThrow(createCaseSchema, input, { stripPrefix: 'case' });
  return callRpc(client, 'create_case', {
    p_case: parsed.case as Record<string, unknown>,
    p_needs_registration: parsed.needs_registration,
    p_allow_duplicate: parsed.allow_duplicate,
  });
}

export interface UpdateCaseOptions {
  /** Save even if the new company / appointment ref. no. / claim number duplicates another case. Default false. */
  allowDuplicate?: boolean;
}

/**
 * Partial update of case fields via rpc `update_case` (lifecycle/status columns are ignored by the DB).
 * If the patch changes company_id / appointment_ref_no / claim_number into a duplicate of another case, the DB raises
 * CmsError code DUPLICATE (detail = the matching case codes, comma separated). Show them to the advocate and, if they
 * confirm, call again with `{ allowDuplicate: true }`.
 */
export async function updateCase(client: CmsClient, caseId: string, patch: CaseUpdateInput, opts: UpdateCaseOptions = {}): Promise<void> {
  const parsed = parseOrThrow(caseUpdateSchema, patch) as Record<string, unknown>;
  const clean = Object.fromEntries(Object.entries(parsed).filter(([k, v]) => k in patch && v !== undefined));
  if (Object.keys(clean).length === 0) return;
  await callRpc(client, 'update_case', {
    p_case_id: caseId,
    p_patch: clean,
    ...(opts.allowDuplicate ? { p_allow_duplicate: true } : {}),
  });
}

/** Case codes from a DUPLICATE CmsError raised by `updateCase` (e.g. ['CMS-2026-00012']). */
export function duplicateCaseCodes(err: { code?: string; detail?: string } | null | undefined): string[] {
  if (!err || err.code !== 'DUPLICATE' || !err.detail) return [];
  return err.detail.match(/CMS-\d{4}-\d+/g) ?? [];
}

// ---------------------------------------------------------------- workflow actions

const remarksOnlySchema = simpleActionSchema.pick({ remarks: true });
const restoreSchema = closeCaseSchema.pick({ note: true });

export type CourierActionInput = z.input<typeof courierActionSchema>;
export type SimpleActionInput = z.input<typeof simpleActionSchema>;
export type RemarksOnlyInput = z.input<typeof remarksOnlySchema>;
export type CloseCaseInput = z.input<typeof closeCaseSchema>;
export type ArchiveCaseInput = z.input<typeof archiveCaseSchema>;
export type AssignOtherInput = z.input<typeof assignOtherSchema>;
export type RestoreCaseInput = z.input<typeof restoreSchema>;

/** Input accepted by `performAction` for each action. `at` is an ISO timestamp (defaults to now() in the DB). */
export interface CaseActionInputMap {
  mark_vakalatnama_received: CourierActionInput;
  mark_jawabdawa_prepared: SimpleActionInput;
  mark_jawabdawa_sent: CourierActionInput;
  mark_jawabdawa_received: CourierActionInput;
  send_for_registration: SimpleActionInput;
  mark_registration_received: SimpleActionInput;
  transfer_to_allocated: RemarksOnlyInput;
  assign_to_other_advocate: AssignOtherInput;
  archive_case: ArchiveCaseInput;
  close_case: CloseCaseInput;
  restore_case: RestoreCaseInput;
}

export type ActionRpcCall = { [N in RpcName]: { name: N; args: RpcContract[N]['args'] } }[RpcName];

/** Pure mapping CaseAction + validated input → RPC name and exact p_ params. Exported for tests/debugging. */
export function buildActionCall<A extends CaseAction>(caseId: string, action: A, input?: CaseActionInputMap[A]): ActionRpcCall {
  const raw: unknown = input ?? {};
  switch (action as CaseAction) {
    case 'mark_vakalatnama_received':
    case 'mark_jawabdawa_sent':
    case 'mark_jawabdawa_received': {
      const v = parseOrThrow(courierActionSchema, raw);
      const args = compact({ p_case_id: caseId, p_at: v.at, p_courier_name: v.courier_name, p_courier_ref: v.courier_ref, p_remarks: v.remarks });
      return { name: action as 'mark_vakalatnama_received' | 'mark_jawabdawa_sent' | 'mark_jawabdawa_received', args };
    }
    case 'mark_jawabdawa_prepared':
    case 'send_for_registration':
    case 'mark_registration_received': {
      const v = parseOrThrow(simpleActionSchema, raw);
      const args = compact({ p_case_id: caseId, p_at: v.at, p_remarks: v.remarks });
      return { name: action as 'mark_jawabdawa_prepared' | 'send_for_registration' | 'mark_registration_received', args };
    }
    case 'transfer_to_allocated': {
      const v = parseOrThrow(remarksOnlySchema, raw);
      return { name: 'transfer_to_allocated', args: compact({ p_case_id: caseId, p_remarks: v.remarks }) };
    }
    case 'assign_to_other_advocate': {
      const v = parseOrThrow(assignOtherSchema, raw);
      return { name: 'assign_to_other_advocate', args: compact({ p_case_id: caseId, p_reason: v.reason }) };
    }
    case 'archive_case': {
      const v = parseOrThrow(archiveCaseSchema, raw);
      return { name: 'archive_case', args: compact({ p_case_id: caseId, p_reason: v.reason, p_note: v.note }) };
    }
    case 'close_case': {
      const v = parseOrThrow(closeCaseSchema, raw);
      return { name: 'close_case', args: compact({ p_case_id: caseId, p_reason: v.reason, p_note: v.note }) };
    }
    case 'restore_case': {
      const v = parseOrThrow(restoreSchema, raw);
      return { name: 'restore_case', args: compact({ p_case_id: caseId, p_note: v.note }) };
    }
    default:
      throw new CmsError('VALIDATION', `Unknown action: ${String(action)}`);
  }
}

/** Run a workflow action (state transition). DB guards mirror `ACTION_GUARDS`; violations raise INVALID_TRANSITION. */
export async function performAction<A extends CaseAction>(
  client: CmsClient,
  caseId: string,
  action: A,
  input?: CaseActionInputMap[A],
): Promise<void> {
  const call = buildActionCall(caseId, action, input);
  await callRpc(client, call.name, call.args as never);
}

// ---------------------------------------------------------------- activity

export interface ActivityParams {
  limit?: number;
}

/** Case timeline, newest first. */
export async function getActivity(client: CmsClient, caseId: string, params: ActivityParams = {}): Promise<CaseActivity[]> {
  const { data } = await run<CaseActivity[]>(
    db(client)
      .from('case_activity')
      .select('*')
      .eq('case_id', caseId)
      .order('occurred_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(Math.min(1000, params.limit ?? 500)),
  );
  return data ?? [];
}
