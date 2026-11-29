import { REPORT_LABELS, REPORT_TYPES, type ReportData, type ReportType } from '@cms/shared';
import { EngineError, type ExportedReportFile, type Platform } from '../types';
import { todayIST } from './format';
import { renderReportHtml } from './html';
import { renderXlsx, XLSX_MIME } from './xlsx';

export type ReportFormat = 'xlsx' | 'pdf';

export const REPORT_MIME: Record<ReportFormat, string> = {
  xlsx: XLSX_MIME,
  pdf: 'application/pdf',
};

/** Report key for a title: REPORT_LABELS reverse lookup, else a slug of the title. */
export function reportSlug(data: Pick<ReportData, 'title'>, report?: ReportType): string {
  if (report && (REPORT_TYPES as readonly string[]).includes(report)) return report;
  const hit = REPORT_TYPES.find((k) => REPORT_LABELS[k] === data.title);
  if (hit) return hit;
  const slug = data.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
  return slug || 'report';
}

/** e.g. `vakalatnama_pending_2026-11-29.xlsx` (date = generated_at in IST). */
export function reportFileName(data: Pick<ReportData, 'title' | 'generated_at'>, format: ReportFormat, report?: ReportType): string {
  const when = Number.isNaN(new Date(data.generated_at).getTime()) ? new Date() : data.generated_at;
  return `${reportSlug(data, report)}_${todayIST(when)}.${format}`;
}

/**
 * Renders report data to a file. XLSX is written with platform.writeTempFile; PDF goes through platform.htmlToPdf.
 * `opts.report` (the ReportRequest.report key) names the file; without it the key is derived from the title.
 */
export async function renderReportFile(
  data: ReportData,
  format: ReportFormat,
  platform: Platform,
  opts: { report?: ReportType } = {},
): Promise<ExportedReportFile> {
  const file_name = reportFileName(data, format, opts.report);
  if (format === 'xlsx') {
    const path = await platform.writeTempFile(file_name, renderXlsx(data));
    return { path, file_name, mime_type: REPORT_MIME.xlsx };
  }
  if (format === 'pdf') {
    if (!platform.htmlToPdf) throw new EngineError('UNKNOWN', 'PDF export is not available on this device');
    const path = await platform.htmlToPdf(renderReportHtml(data), file_name);
    return { path, file_name, mime_type: REPORT_MIME.pdf };
  }
  throw new EngineError('VALIDATION', 'format must be xlsx or pdf');
}
