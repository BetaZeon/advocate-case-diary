import { reportRequestSchema, type ReportData, type ReportRequest, type ReportType } from '@cms/shared';
import type { CmsClient, ExportedFile } from './client';
import { parseOrThrow, toCmsError } from './errors';
import { call } from './internal';

export type { ExportedFile };

export interface ReportParams {
  report: ReportType;
  from?: string | null;
  to?: string | null;
  company_id?: string | null;
}

/** Report rows + column metadata for on-screen preview (engine `get_report`). */
export async function getReportData(client: CmsClient, params: ReportParams): Promise<ReportData> {
  return call(client, 'get_report', {
    p_report: params.report,
    p_from: params.from || null,
    p_to: params.to || null,
    p_company_id: params.company_id || null,
  });
}

/**
 * Generates an XLSX/PDF. http client: returns `{ data: ArrayBuffer, fileName, mimeType }` (POST /api/reports/export).
 * local client: the engine writes a temp file and this returns `{ path, uri, fileName, mimeType }` (share it with
 * expo-sharing). Validates the request first.
 */
export async function exportReport(client: CmsClient, req: ReportRequest): Promise<ExportedFile> {
  const body = parseOrThrow(reportRequestSchema, req);
  try {
    return await client.exportReport(body);
  } catch (e) {
    throw toCmsError(e);
  }
}
