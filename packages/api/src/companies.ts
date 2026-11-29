import { companyInputSchema, type Company, type CompanyInput, type CompanyStatus } from '@cms/shared';
import type { CmsClient } from './client';
import { CmsError, parseOrThrow, toCmsError } from './errors';
import { db, run, sanitizeSearch } from './internal';

const TABLE = 'companies';

export interface CompanyListParams {
  status?: CompanyStatus;
  search?: string;
}

export async function listCompanies(client: CmsClient, params: CompanyListParams = {}): Promise<Company[]> {
  let q = db(client).from(TABLE).select('*');
  if (params.status) q = q.eq('status', params.status);
  const s = params.search ? sanitizeSearch(params.search) : '';
  if (s) q = q.or(`name.ilike.%${s}%,contact_person.ilike.%${s}%,email.ilike.%${s}%`);
  const { data } = await run<Company[]>(q.order('name', { ascending: true }));
  return data ?? [];
}

export async function getCompany(client: CmsClient, id: string): Promise<Company> {
  const { data } = await run<Company | null>(db(client).from(TABLE).select('*').eq('id', id).maybeSingle());
  if (!data) throw new CmsError('NOT_FOUND', 'Company not found.');
  return data;
}

function mapCompanyWriteError(e: unknown): CmsError {
  const err = toCmsError(e);
  if (err.code === 'DUPLICATE') return new CmsError('DUPLICATE', 'A company with this name already exists.', { detail: err.detail, sqlState: err.sqlState, cause: e });
  return err;
}

export async function createCompany(client: CmsClient, input: CompanyInput): Promise<Company> {
  const parsed = parseOrThrow(companyInputSchema, input);
  // owner_id is set by the DB (default auth.uid(); clients have no INSERT grant on it).
  try {
    const { data } = await run<Company>(db(client).from(TABLE).insert(parsed).select('*').single());
    return data;
  } catch (e) {
    throw mapCompanyWriteError(e);
  }
}

/** Partial update; only provided fields are validated and written. */
export async function updateCompany(client: CmsClient, id: string, patch: Partial<CompanyInput>): Promise<Company> {
  const parsed = parseOrThrow(companyInputSchema.partial(), patch);
  const clean = Object.fromEntries(Object.entries(parsed).filter(([k]) => k in patch));
  try {
    const { data } = await run<Company | null>(db(client).from(TABLE).update(clean).eq('id', id).select('*').maybeSingle());
    if (!data) throw new CmsError('NOT_FOUND', 'Company not found.');
    return data;
  } catch (e) {
    throw mapCompanyWriteError(e);
  }
}

export async function setCompanyStatus(client: CmsClient, id: string, status: CompanyStatus): Promise<Company> {
  return updateCompany(client, id, { status });
}

/** Hard delete. Fails with VALIDATION when the company still has cases (FK RESTRICT, SQLSTATE 23503). */
export async function deleteCompany(client: CmsClient, id: string): Promise<void> {
  try {
    await run<null>(db(client).from(TABLE).delete().eq('id', id));
  } catch (e) {
    const err = toCmsError(e);
    if (err.sqlState === '23503') {
      throw new CmsError('VALIDATION', 'Company has cases; mark it Inactive instead.', { detail: err.detail, sqlState: '23503', cause: e });
    }
    throw err;
  }
}

/** Number of cases (any lifecycle) linked to the company. */
export async function companyCaseCount(client: CmsClient, companyId: string): Promise<number> {
  const { count } = await run<null>(
    db(client).from('cases').select('id', { count: 'exact', head: true }).eq('company_id', companyId),
  );
  return count ?? 0;
}
