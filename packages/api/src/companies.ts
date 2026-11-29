import { companyInputSchema, type Company, type CompanyInput, type CompanyStatus } from '@cms/shared';
import type { CmsClient } from './client';
import { parseOrThrow } from './errors';
import { call } from './internal';

export interface CompanyListParams {
  status?: CompanyStatus;
  /** Case-insensitive substring over name, contact person and email. */
  search?: string;
}

/** Companies by name (engine `list_companies`). */
export async function listCompanies(client: CmsClient, params: CompanyListParams = {}): Promise<Company[]> {
  return call(client, 'list_companies', { status: params.status, search: params.search?.trim() || undefined });
}

/** NOT_FOUND when missing. */
export async function getCompany(client: CmsClient, id: string): Promise<Company> {
  return call(client, 'get_company', { id });
}

/** Validates, then `create_company`. DUPLICATE 'A company with this name already exists.' (case-insensitive). */
export async function createCompany(client: CmsClient, input: CompanyInput): Promise<Company> {
  const parsed = parseOrThrow(companyInputSchema, input);
  return call(client, 'create_company', { input: parsed });
}

/** Partial update; only provided fields are validated and written. */
export async function updateCompany(client: CmsClient, id: string, patch: Partial<CompanyInput>): Promise<Company> {
  const parsed = parseOrThrow(companyInputSchema.partial(), patch) as Partial<CompanyInput>;
  const clean = Object.fromEntries(Object.entries(parsed).filter(([k]) => k in patch)) as Partial<CompanyInput>;
  return call(client, 'update_company', { id, patch: clean });
}

export async function setCompanyStatus(client: CmsClient, id: string, status: CompanyStatus): Promise<Company> {
  return updateCompany(client, id, { status });
}

/** Hard delete. VALIDATION 'Company has cases; mark it Inactive instead.' when the company still has cases. */
export async function deleteCompany(client: CmsClient, id: string): Promise<void> {
  await call(client, 'delete_company', { id });
}

/** Number of cases (any lifecycle) linked to the company. */
export async function companyCaseCount(client: CmsClient, companyId: string): Promise<number> {
  const n = await call(client, 'company_case_count', { company_id: companyId });
  return typeof n === 'number' ? n : 0;
}
