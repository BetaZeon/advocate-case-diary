import { LOCAL_OWNER_ID, companyInputSchema, type Company, type EngineArgs, type EngineResult } from '@cms/shared';
import type { Ctx } from './context';
import { compareText, fail, parseOrThrow, parseUuid, sanitizeSearch } from './util';

const COLUMNS = ['name', 'address', 'contact_person', 'contact_number', 'email', 'office_address', 'remarks', 'status'] as const;
const DUP_MESSAGE = 'A company with this name already exists.';

function getById(ctx: Ctx, id: unknown): Company | undefined {
  const u = parseUuid(id);
  return u ? ctx.db.get<Company>(`SELECT * FROM companies WHERE id = ?`, [u]) : undefined;
}

function assertUniqueName(ctx: Ctx, name: string, exceptId: string | null): void {
  const key = name.trim().toLowerCase();
  const clash = ctx.db
    .all<{ id: string; name: string }>(`SELECT id, name FROM companies`)
    .some((c) => c.id !== exceptId && c.name.trim().toLowerCase() === key);
  if (clash) fail('DUPLICATE', DUP_MESSAGE);
}

export function listCompanies(ctx: Ctx, args: EngineArgs<'list_companies'>): EngineResult<'list_companies'> {
  let rows = ctx.db.all<Company>(`SELECT * FROM companies`);
  if (args?.status) rows = rows.filter((c) => c.status === args.status);
  const s = args?.search ? sanitizeSearch(args.search).toLowerCase() : '';
  if (s) {
    rows = rows.filter((c) => [c.name, c.contact_person, c.email].some((v) => v !== null && v.toLowerCase().includes(s)));
  }
  return rows.sort((a, b) => compareText(a.name, b.name) || (a.id < b.id ? -1 : 1));
}

export function getCompany(ctx: Ctx, args: EngineArgs<'get_company'>): EngineResult<'get_company'> {
  const c = getById(ctx, args?.id);
  if (!c) fail('NOT_FOUND', 'Company not found.');
  return c;
}

export function createCompany(ctx: Ctx, args: EngineArgs<'create_company'>): EngineResult<'create_company'> {
  const parsed = parseOrThrow(companyInputSchema, args?.input);
  return ctx.write(() => {
    assertUniqueName(ctx, parsed.name, null);
    const id = ctx.uuid();
    const now = ctx.nowIso();
    ctx.db.run(
      `INSERT INTO companies (id, owner_id, ${COLUMNS.join(', ')}, created_at, updated_at) VALUES (?, ?, ${COLUMNS.map(() => '?').join(', ')}, ?, ?)`,
      [id, LOCAL_OWNER_ID, ...COLUMNS.map((k) => (parsed[k] ?? null) as string | null), now, now],
    );
    return ctx.db.get<Company>(`SELECT * FROM companies WHERE id = ?`, [id])!;
  });
}

export function updateCompany(ctx: Ctx, args: EngineArgs<'update_company'>): EngineResult<'update_company'> {
  const patch = args?.patch ?? {};
  const parsed = parseOrThrow(companyInputSchema.partial(), patch) as Record<string, unknown>;
  const keys = COLUMNS.filter((k) => k in patch && parsed[k] !== undefined);
  return ctx.write(() => {
    const cur = getById(ctx, args?.id);
    if (!cur) fail('NOT_FOUND', 'Company not found.');
    if (keys.length === 0) return cur;
    if (keys.includes('name')) assertUniqueName(ctx, String(parsed.name), cur.id);
    ctx.db.run(`UPDATE companies SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, [
      ...keys.map((k) => (parsed[k] ?? null) as string | null),
      ctx.nowIso(),
      cur.id,
    ]);
    return ctx.db.get<Company>(`SELECT * FROM companies WHERE id = ?`, [cur.id])!;
  });
}

export function deleteCompany(ctx: Ctx, args: EngineArgs<'delete_company'>): null {
  const id = parseUuid(args?.id);
  if (!id) return null;
  return ctx.write(() => {
    const n = ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM cases WHERE company_id = ?`, [id])?.n ?? 0;
    if (n > 0) fail('VALIDATION', 'Company has cases; mark it Inactive instead.');
    ctx.db.run(`DELETE FROM companies WHERE id = ?`, [id]);
    return null;
  });
}

export function companyCaseCount(ctx: Ctx, args: EngineArgs<'company_case_count'>): number {
  const id = parseUuid(args?.company_id);
  if (!id) return 0;
  return ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM cases WHERE company_id = ?`, [id])?.n ?? 0;
}
