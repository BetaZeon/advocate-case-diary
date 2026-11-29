import {
  ACTIVITY_EVENT,
  ARCHIVE_REASON,
  CASE_LIFECYCLE,
  CLOSE_REASON,
  JAWABDAWA_STAGE,
  LOCAL_OWNER_ID,
  REGISTRATION_STATUS,
  VAKALATNAMA_STATUS,
  caseInputSchema,
  caseUpdateSchema,
  type CaseActivity,
  type CaseListItem,
  type CaseRow,
  type CreateCaseResult,
  type EngineArgs,
  type EngineResult,
  type SearchResultRow,
} from '@cms/shared';
import { type Ctx, logActivity, notify } from './context';
import { type CaseListRow, inQueue, loadCaseList, queueRows, stripInternal } from './caselist';
import { addDays, istDate, istMidnightUtc, istYear, isValidDate } from './ist';
import { clean, compareText, fail, paged, pageRange, parseOrThrow, parseUuid, sanitizeSearch } from './util';

// ------------------------------------------------------------------ field spec (private.case_field_spec)

type FieldType = 'uuid' | 'text' | 'date' | 'numeric';
interface FieldSpec {
  key: string;
  type: FieldType;
  max?: number;
  min?: number;
  required: boolean;
}

export const CASE_FIELDS: readonly FieldSpec[] = [
  { key: 'company_id', type: 'uuid', required: true },
  { key: 'appointment_ref_no', type: 'text', max: 100, required: false },
  { key: 'appointment_date', type: 'date', required: true },
  { key: 'case_number', type: 'text', max: 100, required: false },
  { key: 'case_type', type: 'text', max: 100, required: false },
  { key: 'case_title', type: 'text', max: 300, min: 3, required: true },
  { key: 'court_name', type: 'text', max: 200, required: false },
  { key: 'district', type: 'text', max: 100, required: false },
  { key: 'state', type: 'text', max: 100, required: false },
  { key: 'claimant_name', type: 'text', max: 200, min: 2, required: true },
  { key: 'opposite_party_name', type: 'text', max: 200, required: false },
  { key: 'insurance_company', type: 'text', max: 200, required: false },
  { key: 'policy_number', type: 'text', max: 100, required: false },
  { key: 'claim_number', type: 'text', max: 100, required: false },
  { key: 'accident_date', type: 'date', required: false },
  { key: 'vehicle_reg_no', type: 'text', max: 20, required: false },
  { key: 'claim_amount', type: 'numeric', required: false },
  { key: 'description', type: 'text', max: 5000, required: false },
  { key: 'remarks', type: 'text', max: 5000, required: false },
];

/** Canonical text of a numeric(14,2) value. */
function numericText(v: number): string {
  return v.toFixed(2);
}

/** private.normalize_case_field: returns the canonical text form (or null); raises VALIDATION. */
function normalizeField(spec: FieldSpec, raw: unknown): string | null {
  let v: string | null;
  if (raw === null || raw === undefined) v = null;
  else if (typeof raw === 'string') v = raw;
  else if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) fail('VALIDATION', `${spec.key} has an invalid value`);
    v = String(raw);
  } else fail('VALIDATION', `${spec.key} has an invalid type`);

  v = clean(v);
  if (v === null) {
    if (spec.required) fail('VALIDATION', `${spec.key} is required`);
    return null;
  }
  if (spec.key === 'vehicle_reg_no') v = v.replace(/\s+/g, '').toUpperCase();

  if (spec.type === 'text') {
    const len = [...v].length;
    if (spec.max !== undefined && len > spec.max) fail('VALIDATION', `${spec.key} must be at most ${spec.max} characters`);
    if (spec.min !== undefined && len < spec.min) fail('VALIDATION', `${spec.key} must be at least ${spec.min} characters`);
    return v;
  }
  if (spec.type === 'date') {
    if (!isValidDate(v)) fail('VALIDATION', `${spec.key} has an invalid value`);
    return v;
  }
  if (spec.type === 'uuid') {
    const u = parseUuid(v);
    if (!u) fail('VALIDATION', `${spec.key} has an invalid value`);
    return u;
  }
  // numeric(14,2)
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(v)) fail('VALIDATION', `${spec.key} has an invalid value`);
  const n = Math.round(Number(v) * 100) / 100;
  if (!Number.isFinite(n) || n < 0 || Math.abs(n) >= 1e12) fail('VALIDATION', `${spec.key} has an invalid value`);
  return numericText(n);
}

/** Canonical text of a stored column value (`(col)::text`). */
function storedText(key: string, v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (key === 'claim_amount') return numericText(Number(v));
  return String(v);
}

function toColumnValue(key: string, text: string | null): string | number | null {
  if (text === null) return null;
  if (key === 'claim_amount') return Number(text);
  return text;
}

/** Second-line validation with the shared zod schema (what packages/api used to run before calling the RPC). */
function zodCheck(normalized: Record<string, string | null>, partial: boolean): void {
  const input: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(normalized)) input[k] = k === 'claim_amount' && v !== null ? Number(v) : v;
  parseOrThrow(partial ? caseUpdateSchema : caseInputSchema, input);
}

// ------------------------------------------------------------------ helpers

/** private.require_active_company → company name. */
export function requireActiveCompany(ctx: Ctx, companyId: string): string {
  const co = ctx.db.get<{ name: string; status: string }>(`SELECT name, status FROM companies WHERE id = ?`, [companyId]);
  if (!co) fail('NOT_FOUND', `company ${companyId}`);
  if (co.status !== 'active') fail('COMPANY_INACTIVE', `company "${co.name}" is inactive`);
  return co.name;
}

function nextCaseCode(ctx: Ctx): string {
  const year = istYear(ctx.now());
  ctx.db.run(
    `INSERT INTO case_code_counters (year, last_value) VALUES (?, 1)
     ON CONFLICT (year) DO UPDATE SET last_value = last_value + 1`,
    [year],
  );
  const r = ctx.db.get<{ last_value: number }>(`SELECT last_value FROM case_code_counters WHERE year = ?`, [year]);
  return `CMS-${year}-${String(r?.last_value ?? 1).padStart(5, '0')}`;
}

function lowerTrim(s: string | null | undefined): string | null {
  return s === null || s === undefined ? null : s.trim().toLowerCase();
}

// ------------------------------------------------------------------ create_case

export function createCase(ctx: Ctx, args: EngineArgs<'create_case'>): EngineResult<'create_case'> {
  const p = args?.p_case;
  if (p === null || typeof p !== 'object' || Array.isArray(p)) fail('VALIDATION', 'p_case must be a JSON object');
  const n: Record<string, string | null> = {};
  for (const f of CASE_FIELDS) n[f.key] = normalizeField(f, (p as Record<string, unknown>)[f.key]);
  zodCheck(n, false);
  const reg = args.p_needs_registration === true;
  const allowDup = args.p_allow_duplicate === true;
  const companyId = n.company_id as string;
  const ref = n.appointment_ref_no ?? null;
  const claim = n.claim_number ?? null;

  return ctx.write((): CreateCaseResult => {
    const companyName = requireActiveCompany(ctx, companyId);

    if (!allowDup && (ref !== null || claim !== null)) {
      const candidates = ctx.db.all<{ id: string; case_code: string; case_title: string; appointment_ref_no: string | null; claim_number: string | null; created_at: string }>(
        `SELECT id, case_code, case_title, appointment_ref_no, claim_number, created_at FROM cases
          WHERE company_id = ? AND (appointment_ref_no IS NOT NULL OR claim_number IS NOT NULL)
          ORDER BY created_at, case_code`,
        [companyId],
      );
      const lref = lowerTrim(ref);
      const lclaim = lowerTrim(claim);
      const dups = candidates
        .filter((c) => (lref !== null && lowerTrim(c.appointment_ref_no) === lref) || (lclaim !== null && lowerTrim(c.claim_number) === lclaim))
        .map((c) => ({
          id: c.id,
          case_code: c.case_code,
          case_title: c.case_title,
          match: (lref !== null && lowerTrim(c.appointment_ref_no) === lref ? 'appointment_ref_no' : 'claim_number') as
            | 'appointment_ref_no'
            | 'claim_number',
        }));
      if (dups.length > 0) return { status: 'duplicate', duplicates: dups };
    }

    const id = ctx.uuid();
    const code = nextCaseCode(ctx);
    const now = ctx.nowIso();
    const cols = CASE_FIELDS.map((f) => f.key);
    ctx.db.run(
      `INSERT INTO cases (id, owner_id, case_code, ${cols.join(', ')}, lifecycle, created_at, updated_at)
       VALUES (?, ?, ?, ${cols.map(() => '?').join(', ')}, ?, ?, ?)`,
      [id, LOCAL_OWNER_ID, code, ...cols.map((k) => toColumnValue(k, n[k] ?? null)), reg ? 'registration_pending' : 'allocated', now, now],
    );
    ctx.db.run(`INSERT INTO vakalatnama_tracking (case_id, owner_id, status, updated_at) VALUES (?, ?, 'pending_receipt', ?)`, [
      id,
      LOCAL_OWNER_ID,
      now,
    ]);
    ctx.db.run(`INSERT INTO jawabdawa_tracking (case_id, owner_id, stage, updated_at) VALUES (?, ?, 'pending_preparation', ?)`, [
      id,
      LOCAL_OWNER_ID,
      now,
    ]);
    ctx.db.run(`INSERT INTO registration_tracking (case_id, owner_id, status, sent_at, updated_at) VALUES (?, ?, ?, ?, ?)`, [
      id,
      LOCAL_OWNER_ID,
      reg ? 'sent' : 'not_sent',
      reg ? now : null,
      now,
    ]);

    logActivity(ctx, LOCAL_OWNER_ID, id, 'case_created', `Case ${code} created for ${companyName}`, {
      case_code: code,
      company_id: companyId,
      company_name: companyName,
      needs_registration: reg,
      allowed_duplicate: allowDup,
    });
    notify(ctx, LOCAL_OWNER_ID, id, 'case_added', `New case added: ${code}`, `${n.case_title} (${companyName})`);
    if (reg) {
      logActivity(ctx, LOCAL_OWNER_ID, id, 'registration_sent', 'Sent for registration at case creation', {
        at: now,
        from_lifecycle: null,
        to_lifecycle: 'registration_pending',
      });
      notify(ctx, LOCAL_OWNER_ID, id, 'registration_sent', `Sent for registration: ${code}`, n.case_title ?? null);
    }
    return { status: 'created', case_id: id, case_code: code };
  });
}

// ------------------------------------------------------------------ update_case

export function requireCase(ctx: Ctx, caseId: unknown): CaseRow {
  const id = parseUuid(caseId);
  const row = id ? ctx.db.get<CaseRow>(`SELECT * FROM cases WHERE id = ?`, [id]) : undefined;
  if (!row) fail('NOT_FOUND', `case ${caseId === null || caseId === undefined ? 'null' : String(caseId)}`);
  return row;
}

export function updateCase(ctx: Ctx, args: EngineArgs<'update_case'>): EngineResult<'update_case'> {
  return ctx.write(() => {
    const current = requireCase(ctx, args?.p_case_id);
    const patch = args.p_patch;
    if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) fail('VALIDATION', 'p_patch must be a JSON object');
    const allowDup = args.p_allow_duplicate === true;

    const fields: string[] = [];
    const changes: Record<string, { old: string | null; new: string | null }> = {};
    const normalized: Record<string, string | null> = {};
    const cur = current as unknown as Record<string, unknown>;
    for (const f of CASE_FIELDS) {
      if (!Object.prototype.hasOwnProperty.call(patch, f.key)) continue;
      const next = normalizeField(f, (patch as Record<string, unknown>)[f.key]);
      normalized[f.key] = next;
      const old = storedText(f.key, cur[f.key]);
      if (old === next) continue;
      if (f.key === 'company_id') requireActiveCompany(ctx, next as string);
      fields.push(f.key);
      changes[f.key] = { old, new: next };
    }
    zodCheck(normalized, true);
    if (fields.length === 0) return null;

    const now = ctx.nowIso();
    ctx.db.run(`UPDATE cases SET ${fields.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, [
      ...fields.map((k) => toColumnValue(k, changes[k]!.new)),
      now,
      current.id,
    ]);

    if (!allowDup && fields.some((k) => k === 'company_id' || k === 'appointment_ref_no' || k === 'claim_number')) {
      const c = ctx.db.get<{ company_id: string; appointment_ref_no: string | null; claim_number: string | null }>(
        `SELECT company_id, appointment_ref_no, claim_number FROM cases WHERE id = ?`,
        [current.id],
      )!;
      const moved = fields.includes('company_id');
      const checkRef = c.appointment_ref_no !== null && (moved || fields.includes('appointment_ref_no'));
      const checkClaim = c.claim_number !== null && (moved || fields.includes('claim_number'));
      if (checkRef || checkClaim) {
        const lref = lowerTrim(c.appointment_ref_no);
        const lclaim = lowerTrim(c.claim_number);
        const others = ctx.db.all<{ case_code: string; appointment_ref_no: string | null; claim_number: string | null }>(
          `SELECT case_code, appointment_ref_no, claim_number FROM cases WHERE company_id = ? AND id <> ? ORDER BY created_at, case_code`,
          [c.company_id, current.id],
        );
        const codes = others
          .filter((o) => (checkRef && lowerTrim(o.appointment_ref_no) === lref) || (checkClaim && lowerTrim(o.claim_number) === lclaim))
          .map((o) => o.case_code)
          .join(', ');
        if (codes) fail('DUPLICATE', codes, codes);
      }
    }

    logActivity(ctx, current.owner_id, current.id, 'case_updated', `Case details updated: ${fields.join(', ')}`, {
      fields,
      changes,
      allowed_duplicate: allowDup,
    });
    return null;
  });
}

// ------------------------------------------------------------------ reads

export function getCase(ctx: Ctx, args: EngineArgs<'get_case'>): EngineResult<'get_case'> {
  const id = parseUuid(args?.id);
  const c = id ? ctx.db.get<CaseRow>(`SELECT * FROM cases WHERE id = ?`, [id]) : undefined;
  if (!c) fail('NOT_FOUND', 'Case not found.');
  const company = ctx.db.get<EngineResult<'get_company'>>(`SELECT * FROM companies WHERE id = ?`, [c.company_id])!;
  const vakalatnama = ctx.db.get<EngineResult<'get_case'>['vakalatnama']>(`SELECT * FROM vakalatnama_tracking WHERE case_id = ?`, [c.id])!;
  const jawabdawa = ctx.db.get<EngineResult<'get_case'>['jawabdawa']>(`SELECT * FROM jawabdawa_tracking WHERE case_id = ?`, [c.id])!;
  const registration = ctx.db.get<EngineResult<'get_case'>['registration']>(`SELECT * FROM registration_tracking WHERE case_id = ?`, [c.id])!;
  return { ...c, company, vakalatnama, jawabdawa, registration };
}

export function getActivity(ctx: Ctx, args: EngineArgs<'get_activity'>): EngineResult<'get_activity'> {
  const id = parseUuid(args?.case_id);
  if (!id) return [];
  const limit = Math.min(1000, Math.max(1, Math.floor(Number(args.limit ?? 500)) || 500));
  const rows = ctx.db.all<Omit<CaseActivity, 'metadata'> & { metadata: string }>(
    `SELECT * FROM case_activity WHERE case_id = ? ORDER BY occurred_at DESC, id DESC LIMIT ?`,
    [id, limit],
  );
  return rows.map((r) => ({ ...r, metadata: safeJson(r.metadata) }));
}

function safeJson(s: string): Record<string, unknown> {
  try {
    const v = JSON.parse(s) as unknown;
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

// ------------------------------------------------------------------ sorting

const ENUM_ORDER: Record<string, readonly string[]> = {
  lifecycle: CASE_LIFECYCLE,
  previous_lifecycle: CASE_LIFECYCLE,
  vakalatnama_status: VAKALATNAMA_STATUS,
  jawabdawa_stage: JAWABDAWA_STAGE,
  registration_status: REGISTRATION_STATUS,
  close_reason: CLOSE_REASON,
  archive_reason: ARCHIVE_REASON,
  event_type: ACTIVITY_EVENT,
};

function compareValues(column: string, a: unknown, b: unknown): number {
  const order = ENUM_ORDER[column];
  if (order) return order.indexOf(String(a)) - order.indexOf(String(b));
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'boolean' || typeof b === 'boolean') return Number(a) - Number(b);
  return compareText(String(a), String(b));
}

/** ORDER BY column (nulls last in both directions, like nullsFirst:false), then id asc. */
export function sortCaseRows<T extends CaseListItem>(rows: T[], column: string, ascending: boolean): T[] {
  return [...rows].sort((x, y) => {
    const a = (x as Record<string, unknown>)[column];
    const b = (y as Record<string, unknown>)[column];
    const an = a === null || a === undefined;
    const bn = b === null || b === undefined;
    let c = 0;
    if (an && bn) c = 0;
    else if (an) return 1;
    else if (bn) return -1;
    else c = compareValues(column, a, b) * (ascending ? 1 : -1);
    if (c !== 0) return c;
    return x.id < y.id ? -1 : x.id > y.id ? 1 : 0;
  });
}

// ------------------------------------------------------------------ list_queue

const QUEUE_NAMES = ['all', 'my_allocated', 'vakalatnama_pending', 'jawabdawa_to_send', 'jawabdawa_pending', 'registration_pending', 'archived'];

const LIST_SEARCH_COLUMNS = [
  'case_code',
  'case_number',
  'case_title',
  'claimant_name',
  'opposite_party_name',
  'company_name',
  'appointment_ref_no',
  'claim_number',
  'vehicle_reg_no',
] as const;

const SORTABLE = new Set([
  'id', 'case_code', 'case_number', 'case_title', 'claimant_name', 'opposite_party_name', 'company_id', 'company_name',
  'appointment_ref_no', 'appointment_date', 'claim_number', 'vehicle_reg_no', 'lifecycle', 'previous_lifecycle',
  'vakalatnama_status', 'jawabdawa_stage', 'registration_status', 'jawabdawa_sent_at', 'registration_sent_at',
  'close_reason', 'archive_reason', 'created_at', 'last_updated_at', 'days_pending', 'is_overdue',
]);

export function listQueue(ctx: Ctx, args: EngineArgs<'list_queue'>): EngineResult<'list_queue'> {
  const queue = args?.queue;
  if (!QUEUE_NAMES.includes(queue as string)) fail('VALIDATION', `Unknown queue: ${String(queue)}`);
  const { offset, page, pageSize } = pageRange(args.page, args.page_size);
  let rows = queueRows(ctx, queue);

  const f = args.filters ?? {};
  for (const k of ['appointment_from', 'appointment_to', 'created_from', 'created_to'] as const) {
    const v = f[k];
    if (v !== undefined && v !== null && v !== '' && !isValidDate(v)) fail('VALIDATION', `${k} has an invalid value`);
  }
  if (f.company_id) rows = rows.filter((r) => r.company_id === f.company_id);
  if (f.lifecycle?.length) rows = rows.filter((r) => f.lifecycle!.includes(r.lifecycle));
  if (f.vakalatnama_status) rows = rows.filter((r) => r.vakalatnama_status === f.vakalatnama_status);
  if (f.jawabdawa_stage) rows = rows.filter((r) => r.jawabdawa_stage === f.jawabdawa_stage);
  if (f.registration_status) rows = rows.filter((r) => r.registration_status === f.registration_status);
  if (f.appointment_from) rows = rows.filter((r) => r.appointment_date >= f.appointment_from!);
  if (f.appointment_to) rows = rows.filter((r) => r.appointment_date <= f.appointment_to!);
  // created_at filters are IST calendar dates: [from 00:00 IST, to+1 00:00 IST)
  if (f.created_from) {
    const lo = istMidnightUtc(f.created_from);
    rows = rows.filter((r) => r.created_at >= lo);
  }
  if (f.created_to) {
    const hi = istMidnightUtc(addDays(f.created_to, 1));
    rows = rows.filter((r) => r.created_at < hi);
  }

  const s = args.search ? sanitizeSearch(args.search).toLowerCase() : '';
  if (s) {
    rows = rows.filter((r) =>
      LIST_SEARCH_COLUMNS.some((c) => {
        const v = r[c];
        return v !== null && v !== undefined && String(v).toLowerCase().includes(s);
      }),
    );
  }

  const column = args.sort?.column && SORTABLE.has(args.sort.column) ? args.sort.column : 'last_updated_at';
  const ascending = args.sort?.column && SORTABLE.has(args.sort.column) ? (args.sort.ascending ?? false) : false;
  const sorted = sortCaseRows(rows, column, ascending);
  return paged(sorted.slice(offset, offset + pageSize).map(stripInternal), sorted.length, page, pageSize);
}

// ------------------------------------------------------------------ search_cases

function parseFilterDate(v: unknown): string | null {
  const s = clean(v);
  if (s === null) return null;
  if (!isValidDate(s)) fail('VALIDATION', 'invalid filter value');
  return s;
}

export function searchCases(ctx: Ctx, args: EngineArgs<'search_cases'>): EngineResult<'search_cases'> {
  const f = (args?.p_filters ?? {}) as Record<string, unknown>;
  if (typeof f !== 'object' || Array.isArray(f)) fail('VALIDATION', 'p_filters must be a JSON object');
  const q = clean(args?.p_query);
  const limit = Math.min(Math.max(Math.floor(Number(args?.p_limit ?? 50)) || 50, 1), 500);
  const offset = Math.max(Math.floor(Number(args?.p_offset ?? 0)) || 0, 0);

  const companyRaw = clean(f.company_id);
  let company: string | null = null;
  if (companyRaw !== null) {
    company = parseUuid(companyRaw);
    if (!company) fail('VALIDATION', 'invalid filter value');
  }
  const appFrom = parseFilterDate(f.appointment_from);
  const appTo = parseFilterDate(f.appointment_to);
  const crFrom = parseFilterDate(f.created_from);
  const crTo = parseFilterDate(f.created_to);
  let lifecycles: string[] | null = null;
  if (Array.isArray(f.lifecycle)) {
    const l = f.lifecycle.map((e) => (e === null || e === undefined ? '' : String(e))).filter((e) => e !== '');
    lifecycles = l.length ? l : null;
  } else if (typeof f.lifecycle === 'string' && clean(f.lifecycle) !== null) lifecycles = [f.lifecycle];
  const vak = clean(f.vakalatnama_status);
  const jaw = clean(f.jawabdawa_stage);
  const reg = clean(f.registration_status);

  const lq = q?.toLowerCase() ?? null;
  const vq = q ? q.replace(/[\s-]+/g, '').toUpperCase() : null;
  const has = (v: string | null) => v !== null && lq !== null && v.toLowerCase().includes(lq);

  const rows = loadCaseList(ctx).filter((l) => {
    if (lq !== null) {
      const hit =
        has(l.case_code) ||
        has(l.case_number) ||
        has(l.case_title) ||
        has(l.claimant_name) ||
        has(l.opposite_party_name) ||
        has(l.company_name) ||
        has(l.claim_number) ||
        has(l.appointment_ref_no) ||
        (vq !== '' && vq !== null && (l.vehicle_reg_no ?? '').replace(/[\s-]+/g, '').toUpperCase().includes(vq));
      if (!hit) return false;
    }
    if (company !== null && l.company_id !== company) return false;
    if (lifecycles !== null && !lifecycles.includes(l.lifecycle)) return false;
    if (vak !== null && l.vakalatnama_status !== vak) return false;
    if (jaw !== null && l.jawabdawa_stage !== jaw) return false;
    if (reg !== null && l.registration_status !== reg) return false;
    if (appFrom !== null && l.appointment_date < appFrom) return false;
    if (appTo !== null && l.appointment_date > appTo) return false;
    if (crFrom !== null && istDate(l.created_at) < crFrom) return false;
    if (crTo !== null && istDate(l.created_at) > crTo) return false;
    return true;
  });
  const sorted = sortCaseRows(rows, 'last_updated_at', false);
  const total = sorted.length;
  return sorted.slice(offset, offset + limit).map((r): SearchResultRow => ({ ...stripInternal(r), total_count: total }));
}

export { inQueue };
export type { CaseListRow };
