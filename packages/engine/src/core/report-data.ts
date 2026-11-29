/** get_report (migration 012): ReportData for all 9 report types. */
import { LABELS, QUEUE_LABELS, REPORT_LABELS, REPORT_TYPES, type EngineArgs, type ReportData, type ReportType } from '@cms/shared';
import type { Ctx } from './context';
import { AGEING_QUEUES, getThresholds, loadCaseList, queueRows, queueThreshold } from './caselist';
import { addDays, formatMonth, istDate, isValidDate, todayIst } from './ist';
import { compareText, fail, parseUuid } from './util';

type Col = ReportData['columns'][number];
type Row = ReportData['rows'][number];

const col = (key: string, label: string, type: Col['type']): Col => ({ key, label, type });

const BASE_COLS: Col[] = [
  col('case_code', 'Case ID', 'text'),
  col('case_number', 'Case Number', 'text'),
  col('case_title', 'Case Title', 'text'),
  col('claimant_name', 'Claimant', 'text'),
  col('company_name', 'Company', 'text'),
  col('appointment_date', 'Appointment Date', 'date'),
];
const AGE_COLS: Col[] = [col('days_pending', 'Days Pending', 'number'), col('overdue', 'Overdue', 'text')];

function inRange(date: string, from: string | null, to: string | null): boolean {
  return (from === null || date >= from) && (to === null || date <= to);
}

function optDate(v: unknown, name: string): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v !== 'string' || !isValidDate(v)) fail('VALIDATION', `${name} has an invalid value`);
  return v;
}

export function getReport(ctx: Ctx, args: EngineArgs<'get_report'>): ReportData {
  const report = args?.p_report as ReportType;
  if (!(REPORT_TYPES as readonly string[]).includes(report)) fail('VALIDATION', `unknown report type ${report ?? 'null'}`);
  const from = optDate(args.p_from, 'p_from');
  const to = optDate(args.p_to, 'p_to');
  if (from !== null && to !== null && from > to) fail('VALIDATION', 'from date must be on or before to date');
  let companyId: string | null = null;
  let companyName: string | null = null;
  if (args.p_company_id !== null && args.p_company_id !== undefined && args.p_company_id !== '') {
    companyId = parseUuid(args.p_company_id);
    if (!companyId) fail('VALIDATION', 'p_company_id has an invalid value');
    const co = ctx.db.get<{ name: string }>(`SELECT name FROM companies WHERE id = ?`, [companyId]);
    if (!co) fail('NOT_FOUND', `company ${companyId}`);
    companyName = co.name;
  }
  const matchCompany = (id: string) => companyId === null || id === companyId;
  const today = todayIst(ctx.now());

  let columns: Col[];
  let rows: Row[];

  if (report === 'total_cases') {
    columns = [
      ...BASE_COLS,
      col('appointment_ref_no', 'Appointment Ref. No.', 'text'),
      col('claim_number', 'Claim Number', 'text'),
      col('vehicle_reg_no', 'Vehicle Reg. No.', 'text'),
      col('status', 'Status', 'text'),
      col('vakalatnama', 'Vakalatnama', 'text'),
      col('jawabdawa', 'Jawabdawa', 'text'),
      col('registration', 'Registration', 'text'),
      col('created_on', 'Created On', 'date'),
    ];
    rows = loadCaseList(ctx)
      .filter((l) => inRange(l.appointment_date, from, to) && matchCompany(l.company_id))
      .sort((a, b) => (a.appointment_date < b.appointment_date ? 1 : a.appointment_date > b.appointment_date ? -1 : compareText(a.case_code, b.case_code)))
      .map((l) => ({
        case_code: l.case_code,
        case_number: l.case_number,
        case_title: l.case_title,
        claimant_name: l.claimant_name,
        company_name: l.company_name,
        appointment_date: l.appointment_date,
        appointment_ref_no: l.appointment_ref_no,
        claim_number: l.claim_number,
        vehicle_reg_no: l.vehicle_reg_no,
        status: LABELS.lifecycle[l.lifecycle],
        vakalatnama: LABELS.vakalatnama[l.vakalatnama_status],
        jawabdawa: LABELS.jawabdawa[l.jawabdawa_stage],
        registration: LABELS.registration[l.registration_status],
        created_on: istDate(l.created_at),
      }));
  } else if (report === 'company_wise') {
    columns = [
      col('company_name', 'Company', 'text'),
      col('company_status', 'Company Status', 'text'),
      col('total', 'Total Cases', 'number'),
      col('allocated', 'Allocated', 'number'),
      col('registration_pending', 'Registration Pending', 'number'),
      col('closed', 'Closed', 'number'),
      col('archived', 'Archived', 'number'),
    ];
    const companies = ctx.db.all<{ id: string; name: string; status: string }>(`SELECT id, name, status FROM companies`);
    const cases = ctx.db.all<{ company_id: string; lifecycle: string; appointment_date: string }>(`SELECT company_id, lifecycle, appointment_date FROM cases`);
    rows = companies
      .filter((co) => matchCompany(co.id))
      .map((co) => {
        const mine = cases.filter((c) => c.company_id === co.id && inRange(c.appointment_date, from, to));
        const n = (lc: string) => mine.filter((c) => c.lifecycle === lc).length;
        return {
          company_name: co.name,
          company_status: co.status === 'active' ? 'Active' : 'Inactive',
          total: mine.length,
          allocated: n('allocated'),
          registration_pending: n('registration_pending'),
          closed: n('closed'),
          archived: n('archived'),
        };
      })
      .sort((a, b) => b.total - a.total || compareText(a.company_name, b.company_name));
  } else if (report === 'vakalatnama_pending' || report === 'jawabdawa_to_send' || report === 'jawabdawa_pending' || report === 'registration_pending') {
    const extra: Col[] =
      report === 'jawabdawa_to_send'
        ? [col('jawabdawa', 'Jawabdawa Stage', 'text')]
        : report === 'jawabdawa_pending'
          ? [col('sent_on', 'Sent to Company On', 'date')]
          : report === 'registration_pending'
            ? [col('registration', 'Registration Status', 'text'), col('sent_on', 'Sent for Registration On', 'date')]
            : [];
    columns = [...BASE_COLS, ...extra, ...AGE_COLS];
    rows = queueRows(ctx, report)
      .filter((q) => inRange(q.appointment_date, from, to) && matchCompany(q.company_id))
      .sort((a, b) => {
        const da = a.days_pending;
        const db = b.days_pending;
        if (da !== db) {
          if (da === null) return 1;
          if (db === null) return -1;
          return db - da;
        }
        return compareText(a.case_code, b.case_code);
      })
      .map((q) => {
        const r: Row = {
          case_code: q.case_code,
          case_number: q.case_number,
          case_title: q.case_title,
          claimant_name: q.claimant_name,
          company_name: q.company_name,
          appointment_date: q.appointment_date,
        };
        if (report === 'jawabdawa_to_send') r.jawabdawa = LABELS.jawabdawa[q.jawabdawa_stage];
        if (report === 'registration_pending') r.registration = LABELS.registration[q.registration_status];
        if (report === 'jawabdawa_pending') r.sent_on = q.jawabdawa_sent_at ? istDate(q.jawabdawa_sent_at) : null;
        if (report === 'registration_pending') r.sent_on = q.registration_sent_at ? istDate(q.registration_sent_at) : null;
        r.days_pending = q.days_pending;
        r.overdue = q.is_overdue ? 'Yes' : 'No';
        return r;
      });
  } else if (report === 'archived_cases') {
    columns = [
      ...BASE_COLS,
      col('status', 'Status', 'text'),
      col('reason', 'Reason', 'text'),
      col('status_date', 'Closed / Archived On', 'date'),
      col('note', 'Note', 'text'),
    ];
    const cases = ctx.db.all<{
      case_code: string; case_number: string | null; case_title: string; claimant_name: string; company_name: string;
      appointment_date: string; lifecycle: 'archived' | 'closed'; archive_reason: keyof typeof LABELS.archiveReason | null;
      close_reason: keyof typeof LABELS.closeReason | null; archived_at: string | null; closed_at: string | null;
      status_note: string | null; company_id: string;
    }>(
      `SELECT c.case_code, c.case_number, c.case_title, c.claimant_name, co.name AS company_name, c.appointment_date, c.lifecycle,
              c.archive_reason, c.close_reason, c.archived_at, c.closed_at, c.status_note, c.company_id
         FROM cases c JOIN companies co ON co.id = c.company_id
        WHERE c.lifecycle IN ('archived', 'closed')`,
    );
    rows = cases
      .filter((c) => inRange(c.appointment_date, from, to) && matchCompany(c.company_id))
      .sort((a, b) => {
        const ta = a.archived_at ?? a.closed_at;
        const tb = b.archived_at ?? b.closed_at;
        if (ta !== tb) {
          if (ta === null) return 1;
          if (tb === null) return -1;
          return ta < tb ? 1 : -1;
        }
        return compareText(a.case_code, b.case_code);
      })
      .map((c) => {
        const ts = c.archived_at ?? c.closed_at;
        return {
          case_code: c.case_code,
          case_number: c.case_number,
          case_title: c.case_title,
          claimant_name: c.claimant_name,
          company_name: c.company_name,
          appointment_date: c.appointment_date,
          status: LABELS.lifecycle[c.lifecycle],
          reason: c.archive_reason ? LABELS.archiveReason[c.archive_reason] : c.close_reason ? LABELS.closeReason[c.close_reason] : null,
          status_date: ts ? istDate(ts) : null,
          note: c.status_note,
        };
      });
  } else if (report === 'month_wise_allocation') {
    columns = [
      col('month', 'Month', 'text'),
      col('total', 'Cases Allocated', 'number'),
      col('allocated', 'Allocated', 'number'),
      col('registration_pending', 'Registration Pending', 'number'),
      col('closed', 'Closed', 'number'),
      col('archived', 'Archived', 'number'),
    ];
    const cases = ctx.db.all<{ company_id: string; lifecycle: string; appointment_date: string }>(`SELECT company_id, lifecycle, appointment_date FROM cases`);
    const buckets = new Map<string, { total: number; allocated: number; registration_pending: number; closed: number; archived: number }>();
    for (const c of cases) {
      if (!inRange(c.appointment_date, from, to) || !matchCompany(c.company_id)) continue;
      const m = `${c.appointment_date.slice(0, 7)}-01`;
      const b = buckets.get(m) ?? { total: 0, allocated: 0, registration_pending: 0, closed: 0, archived: 0 };
      b.total++;
      if (c.lifecycle === 'allocated' || c.lifecycle === 'registration_pending' || c.lifecycle === 'closed' || c.lifecycle === 'archived') b[c.lifecycle]++;
      buckets.set(m, b);
    }
    rows = [...buckets.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([m, b]) => ({ month: formatMonth(m), ...b }));
  } else {
    // ageing
    columns = [
      col('queue', 'Queue', 'text'),
      ...BASE_COLS,
      col('pending_since', 'Pending Since', 'date'),
      col('days_pending', 'Days Pending', 'number'),
      col('threshold_days', 'Threshold (Days)', 'number'),
    ];
    const t = getThresholds(ctx);
    const all = loadCaseList(ctx);
    const items: (Row & { _days: number })[] = [];
    for (const q of AGEING_QUEUES) {
      for (const r of queueRows(ctx, q, all, today)) {
        if (!r.is_overdue || r.days_pending === null) continue;
        if (!inRange(r.appointment_date, from, to) || !matchCompany(r.company_id)) continue;
        items.push({
          _days: r.days_pending,
          queue: QUEUE_LABELS[q],
          case_code: r.case_code,
          case_number: r.case_number,
          case_title: r.case_title,
          claimant_name: r.claimant_name,
          company_name: r.company_name,
          appointment_date: r.appointment_date,
          pending_since: addDays(today, -r.days_pending),
          days_pending: r.days_pending,
          threshold_days: queueThreshold(q, t),
        });
      }
    }
    rows = items
      .sort((a, b) => b._days - a._days || compareText(String(a.case_code), String(b.case_code)))
      .map(({ _days: _d, ...r }) => r);
  }

  return {
    title: REPORT_LABELS[report],
    generated_at: ctx.nowIso(),
    filters: { from, to, company_id: companyId, company_name: companyName },
    columns,
    rows,
  };
}
