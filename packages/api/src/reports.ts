import {
  EDGE_FUNCTIONS,
  reportRequestSchema,
  type ReportData,
  type ReportRequest,
  type ReportType,
} from '@cms/shared';
import { getClientConfig, type CmsClient } from './client';
import { CmsError, parseOrThrow, toCmsError } from './errors';
import { callRpc } from './internal';

export interface ReportParams {
  report: ReportType;
  from?: string | null;
  to?: string | null;
  company_id?: string | null;
}

/** Report rows + column metadata for on-screen preview (rpc get_report). */
export async function getReportData(client: CmsClient, params: ReportParams): Promise<ReportData> {
  return callRpc(client, 'get_report', {
    p_report: params.report,
    p_from: params.from || null,
    p_to: params.to || null,
    p_company_id: params.company_id || null,
  });
}

export interface ExportedFile {
  /** Raw file bytes. Web: `new Blob([data], { type: mimeType })`. RN: base64-encode and write with expo-file-system. */
  data: ArrayBuffer;
  fileName: string;
  mimeType: string;
}

const FORMAT_MIME = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
} as const;

function fileNameFromDisposition(header: string | null): string | null {
  if (!header) return null;
  const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(header);
  if (star?.[1]) {
    try {
      return decodeURIComponent(star[1].trim().replace(/^"|"$/g, ''));
    } catch {
      /* fall through */
    }
  }
  const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(header);
  return plain?.[1]?.trim() || null;
}

async function toArrayBuffer(res: Response): Promise<ArrayBuffer> {
  if (typeof res.arrayBuffer === 'function') {
    try {
      return await res.arrayBuffer();
    } catch {
      /* older RN fetch polyfills: fall back to blob */
    }
  }
  const blob = await res.blob();
  if (typeof blob.arrayBuffer === 'function') return blob.arrayBuffer();
  // FileReader exists on RN and browsers
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const FR = (globalThis as { FileReader?: new () => FileReader }).FileReader;
    if (!FR) return reject(new Error('Cannot read binary response'));
    const r = new FR();
    r.onload = () => resolve(r.result as ArrayBuffer);
    r.onerror = () => reject(r.error ?? new Error('Cannot read binary response'));
    r.readAsArrayBuffer(blob);
  });
}

/**
 * Generates an XLSX/PDF via the `export-report` edge function and returns the raw bytes.
 *
 * Uses a direct `fetch` to `${url}/functions/v1/export-report` (with the user's access token) rather than
 * `client.functions.invoke`, because invoke only returns binary for octet-stream/pdf content types and
 * would decode an XLSX response as text, corrupting it. `fetch().arrayBuffer()` works on web, Node and RN.
 */
export async function exportReport(client: CmsClient, req: ReportRequest): Promise<ExportedFile> {
  const body = parseOrThrow(reportRequestSchema, req);
  const { url, anonKey, fetch: customFetch } = getClientConfig(client);
  const { data: sess } = await client.auth.getSession();
  const token = sess.session?.access_token;
  if (!token) throw new CmsError('AUTH', 'You are not signed in.');

  const doFetch = customFetch ?? fetch;
  let res: Response;
  try {
    res = await doFetch(`${url}/functions/v1/${EDGE_FUNCTIONS.exportReport}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: anonKey,
        'Content-Type': 'application/json',
        Accept: `${FORMAT_MIME[body.format]}, application/json`,
      },
      body: JSON.stringify(body),
    });
  } catch (e) {
    throw new CmsError('NETWORK', undefined, { detail: e instanceof Error ? e.message : String(e), cause: e });
  }

  if (!res.ok) {
    let msg = '';
    try {
      const j = (await res.json()) as { error?: unknown; message?: unknown };
      msg = typeof j.error === 'string' ? j.error : typeof j.message === 'string' ? j.message : '';
    } catch {
      /* non-JSON error body */
    }
    if (res.status === 401 || res.status === 403) throw new CmsError('AUTH', undefined, { detail: msg, sqlState: String(res.status) });
    const err = toCmsError({ message: msg || `export-report failed (${res.status})` });
    throw err.code === 'UNKNOWN' ? new CmsError('UNKNOWN', 'Report export failed. Please try again.', { detail: err.detail, sqlState: String(res.status) }) : err;
  }

  const data = await toArrayBuffer(res);
  const headerType = (res.headers.get('Content-Type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  const mimeType = headerType === FORMAT_MIME.xlsx || headerType === FORMAT_MIME.pdf ? headerType : FORMAT_MIME[body.format];
  const date = new Date().toISOString().slice(0, 10);
  const fileName = fileNameFromDisposition(res.headers.get('Content-Disposition')) ?? `${body.report}-${date}.${body.format}`;
  return { data, fileName, mimeType };
}
