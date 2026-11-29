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
  type CaseDetail,
  type CaseFilters,
  type CaseInput,
  type CaseListItem,
  type CreateCaseResult,
  type Paged,
  type QueueName,
  type EngineArgs,
  type EngineMethodName,
  type SearchResultRow,
} from '@cms/shared';
import type { CmsClient } from './client';
import { CmsError, parseOrThrow } from './errors';
import { call, compact, pageRange } from './internal';

export type { CaseDetail, Paged, QueueName };

// ---------------------------------------------------------------- lists / queues

export type CaseSortColumn = keyof CaseListItem;

export interface CaseListParams {
  /** 1-based page number. Default 1. */
  page?: number;
  /** Default 25, max 200. */
  pageSize?: number;
  /** Default last_updated_at descending (tie-break id). */
  sort?: { column: CaseSortColumn; ascending?: boolean };
  filters?: CaseFilters;
  /** Case-insensitive substring over code, number, title, claimant, opposite party, company, ref no, claim no, vehicle. */
  search?: string;
}

/** Paginated rows of a queue (engine `list_queue`; same membership as the old QUEUE_VIEWS). */
export async function listQueue(client: CmsClient, queue: QueueName, params: CaseListParams = {}): Promise<Paged<CaseListItem>> {
  if (!Object.prototype.hasOwnProperty.call(QUEUE_VIEWS, queue)) throw new CmsError('VALIDATION', `Unknown queue: ${String(queue)}`);
  const { page, pageSize } = pageRange(params.page, params.pageSize);
  const search = params.search?.trim();
  const filters = params.filters ? compact(params.filters as Record<string, unknown>) : undefined;
  return call(client, 'list_queue', {
    queue,
    page,
    page_size: pageSize,
    sort: params.sort,
    filters: filters && Object.keys(filters).length ? (filters as CaseFilters) : undefined,
    search: search || undefined,
  });
}

export interface SearchCasesParams {
  query?: string;
  filters?: CaseFilters;
  page?: number;
  pageSize?: number;
}

/** Global search (engine `search_cases`). */
export async function searchCases(client: CmsClient, params: SearchCasesParams = {}): Promise<Paged<CaseListItem>> {
  const { offset, page, pageSize } = pageRange(params.page, params.pageSize);
  const rows = await call(client, 'search_cases', {
    p_query: params.query?.trim() || null,
    p_filters: (params.filters ?? {}) as Record<string, unknown>,
    p_limit: pageSize,
    p_offset: offset,
  });
  const list: SearchResultRow[] = rows ?? [];
  const total = list[0]?.total_count ?? 0;
  const items: CaseListItem[] = list.map(({ total_count: _t, ...rest }) => rest);
  return { rows: items, total, page, pageSize, pageCount: Math.max(1, Math.ceil(total / pageSize)) };
}

// ---------------------------------------------------------------- detail

/** Case + company + the three tracking rows (engine `get_case`). NOT_FOUND when missing. */
export async function getCase(client: CmsClient, id: string): Promise<CaseDetail> {
  return call(client, 'get_case', { id });
}

// ---------------------------------------------------------------- create / update

export type CreateCaseInput = z.input<typeof createCaseSchema>;
export type CaseUpdateInput = Partial<CaseInput>;

/**
 * Validates and calls engine `create_case`. Returns `{status:'duplicate', duplicates}` (not an error) when
 * appointment_ref_no / claim_number match an existing case and `allow_duplicate` is false — the UI should
 * show the matches and re-submit with `allow_duplicate: true` if the advocate confirms.
 */
export async function createCase(client: CmsClient, input: CreateCaseInput): Promise<CreateCaseResult> {
  const parsed = parseOrThrow(createCaseSchema, input, { stripPrefix: 'case' });
  return call(client, 'create_case', {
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
 * Partial update of case fields (lifecycle/status columns are ignored by the engine).
 * Engine method `update_case`. If the patch changes company_id / appointment_ref_no / claim_number into a duplicate of another case, the DB raises
 * CmsError code DUPLICATE (detail/message = the matching case codes, comma separated). Show them to the advocate and, if they
 * confirm, call again with `{ allowDuplicate: true }`.
 */
export async function updateCase(client: CmsClient, caseId: string, patch: CaseUpdateInput, opts: UpdateCaseOptions = {}): Promise<void> {
  const parsed = parseOrThrow(caseUpdateSchema, patch) as Record<string, unknown>;
  const clean = Object.fromEntries(Object.entries(parsed).filter(([k, v]) => k in patch && v !== undefined));
  if (Object.keys(clean).length === 0) return;
  await call(client, 'update_case', {
    p_case_id: caseId,
    p_patch: clean,
    ...(opts.allowDuplicate ? { p_allow_duplicate: true } : {}),
  });
}

/** Case codes from a DUPLICATE CmsError raised by `updateCase` (e.g. ['CMS-2026-00012']). */
export function duplicateCaseCodes(err: { code?: string; detail?: string; message?: string } | null | undefined): string[] {
  if (!err || err.code !== 'DUPLICATE') return [];
  const fromDetail = err.detail?.match(/CMS-\d{4}-\d+/g);
  if (fromDetail?.length) return [...new Set(fromDetail)];
  return [...new Set(err.message?.match(/CMS-\d{4}-\d+/g) ?? [])];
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

/** Input accepted by `performAction` for each action. `at` is an ISO timestamp (defaults to now in the engine). */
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

type ActionMethod = CaseAction & EngineMethodName;
/** Engine method + args for a workflow action (method names = the old RPC names). */
export type ActionRpcCall = { [N in ActionMethod]: { name: N; args: EngineArgs<N> } }[ActionMethod];

/** Pure mapping CaseAction + validated input → engine method name (same as the old RPC) and exact p_ args. Exported for tests/debugging. */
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

/** Run a workflow action (state transition). Engine guards mirror `ACTION_GUARDS`; violations raise INVALID_TRANSITION. */
export async function performAction<A extends CaseAction>(
  client: CmsClient,
  caseId: string,
  action: A,
  input?: CaseActionInputMap[A],
): Promise<void> {
  const c = buildActionCall(caseId, action, input);
  await call(client, c.name, c.args as never);
}

// ---------------------------------------------------------------- activity

export interface ActivityParams {
  /** Default 500, max 1000. */
  limit?: number;
}

/** Case timeline, newest first (engine `get_activity`). */
export async function getActivity(client: CmsClient, caseId: string, params: ActivityParams = {}): Promise<CaseActivity[]> {
  return call(client, 'get_activity', {
    case_id: caseId,
    limit: params.limit === undefined ? undefined : Math.max(1, Math.min(1000, Math.floor(params.limit))),
  });
}
