/**
 * POST /functions/v1/export-report
 * Headers: Authorization: Bearer <user access token>, apikey, Content-Type: application/json
 * Body (ReportRequest): { report, format: 'xlsx'|'pdf', from?: 'YYYY-MM-DD', to?: 'YYYY-MM-DD', company_id?: uuid }
 * → 200 file bytes + Content-Disposition: attachment; filename="<report>-<yyyy-mm-dd>.<ext>"
 * → 400 { error: 'VALIDATION: ...' } | 401 { error: 'UNAUTHORIZED' } | 404 { error: 'NOT_FOUND: ...' } | 500
 *
 * Data comes from rpc get_report called with a USER-scoped client, so RLS restricts rows to the caller.
 * The service role key is never used here.
 */
import { corsHeaders, handlePreflight } from '../_shared/cors.ts';
import { bearerToken, errorResponse, methodNotAllowed } from '../_shared/http.ts';
import { userClient } from '../_shared/supabase.ts';
import { todayIST, type ReportData } from './format.ts';
import { renderPdf } from './pdf.ts';
import { renderXlsx } from './xlsx.ts';

export const REPORT_TYPES = [
  'total_cases',
  'company_wise',
  'vakalatnama_pending',
  'jawabdawa_pending',
  'jawabdawa_to_send',
  'registration_pending',
  'archived_cases',
  'month_wise_allocation',
  'ageing',
] as const;
type ReportType = (typeof REPORT_TYPES)[number];
type Format = 'xlsx' | 'pdf';

const MIME: Record<Format, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isRealDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

interface ParsedRequest { report: ReportType; format: Format; from: string | null; to: string | null; company_id: string | null }

/** Mirrors reportRequestSchema in packages/shared/src/schemas.ts. Empty strings/null are treated as absent. */
export function parseRequest(body: unknown): { ok: true; value: ParsedRequest } | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'VALIDATION: body must be a JSON object' };
  const b = body as Record<string, unknown>;
  if (typeof b.report !== 'string' || !(REPORT_TYPES as readonly string[]).includes(b.report)) {
    return { ok: false, error: `VALIDATION: report must be one of ${REPORT_TYPES.join(', ')}` };
  }
  if (b.format !== 'xlsx' && b.format !== 'pdf') return { ok: false, error: 'VALIDATION: format must be xlsx or pdf' };
  const opt = (k: string) => (b[k] == null || b[k] === '' ? null : b[k]);
  const from = opt('from');
  const to = opt('to');
  const company = opt('company_id');
  if (from !== null && (typeof from !== 'string' || !isRealDate(from))) return { ok: false, error: 'VALIDATION: from must be a date YYYY-MM-DD' };
  if (to !== null && (typeof to !== 'string' || !isRealDate(to))) return { ok: false, error: 'VALIDATION: to must be a date YYYY-MM-DD' };
  if (from && to && (from as string) > (to as string)) return { ok: false, error: 'VALIDATION: from date must be on or before to date' };
  if (company !== null && (typeof company !== 'string' || !UUID_RE.test(company))) {
    return { ok: false, error: 'VALIDATION: company_id must be a UUID' };
  }
  return {
    ok: true,
    value: {
      report: b.report as ReportType,
      format: b.format,
      from: from as string | null,
      to: to as string | null,
      company_id: company as string | null,
    },
  };
}

async function handler(req: Request): Promise<Response> {
  const pre = handlePreflight(req);
  if (pre) return pre;
  if (req.method !== 'POST') return methodNotAllowed();

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return errorResponse(400, 'VALIDATION: request body must be valid JSON');
  }
  const parsed = parseRequest(body);
  if (!parsed.ok) return errorResponse(400, parsed.error);
  const { report, format, from, to, company_id } = parsed.value;

  const token = bearerToken(req);
  if (!token) return errorResponse(401, 'UNAUTHORIZED');
  const supabase = userClient(`Bearer ${token}`);
  // Rejects anon/service keys and expired/forged tokens: we need a real signed-in user.
  const { data: userData, error: userErr } = await supabase.auth.getUser(token);
  if (userErr || !userData?.user) return errorResponse(401, 'UNAUTHORIZED');

  const { data, error } = await supabase.rpc('get_report', {
    p_report: report,
    p_from: from,
    p_to: to,
    p_company_id: company_id,
  });
  if (error) {
    const msg = error.message ?? 'get_report failed';
    if (msg.startsWith('NOT_FOUND')) return errorResponse(404, msg);
    if (msg.startsWith('VALIDATION') || error.code === '22007' || error.code === '22008' || error.code === '22P02') {
      return errorResponse(400, msg.startsWith('VALIDATION') ? msg : `VALIDATION: ${msg}`);
    }
    if (error.code === '42501' || error.code === 'PGRST301' || /JWT/i.test(msg)) return errorResponse(401, 'UNAUTHORIZED');
    console.error('get_report error', error);
    return errorResponse(500, 'REPORT_FAILED');
  }

  const reportData = data as ReportData;
  let bytes: Uint8Array;
  try {
    bytes = format === 'xlsx' ? await renderXlsx(reportData) : await renderPdf(reportData);
  } catch (e) {
    console.error('render error', e);
    return errorResponse(500, 'RENDER_FAILED');
  }

  const fileName = `${report}-${todayIST()}.${format}`;
  return new Response(bytes, {
    status: 200,
    headers: {
      ...corsHeaders,
      'Content-Type': MIME[format],
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Content-Length': String(bytes.byteLength),
      'Cache-Control': 'no-store',
    },
  });
}

Deno.serve(handler);
