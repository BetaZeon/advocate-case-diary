/** get_dashboard (migration 005) */
import type { CaseListItem, DashboardData, DashboardKpis, QueueKey } from '@cms/shared';
import type { Ctx } from './context';
import { AGEING_QUEUES, loadCaseList, queueRows, stripInternal } from './caselist';
import { istDate, todayIst } from './ist';
import { compareText } from './util';

function byDesc<T>(key: (t: T) => string, tie: (t: T) => string) {
  return (a: T, b: T) => (key(a) < key(b) ? 1 : key(a) > key(b) ? -1 : tie(a) < tie(b) ? 1 : tie(a) > tie(b) ? -1 : 0);
}

/** Overdue rows of every ageing queue, most days pending first, then case_code. */
export function overdueItems(ctx: Ctx, today?: string): (CaseListItem & { queue: QueueKey })[] {
  const rows = loadCaseList(ctx);
  const day = today ?? todayIst(ctx.now());
  const out: (CaseListItem & { queue: QueueKey })[] = [];
  for (const q of AGEING_QUEUES) {
    for (const r of queueRows(ctx, q, rows, day)) if (r.is_overdue) out.push({ queue: q, ...stripInternal(r) });
  }
  return out.sort((a, b) => (b.days_pending ?? 0) - (a.days_pending ?? 0) || compareText(a.case_code, b.case_code));
}

export function getDashboard(ctx: Ctx): DashboardData {
  const rows = loadCaseList(ctx);
  const count = (p: (r: CaseListItem) => boolean) => rows.filter(p).length;
  const overdue = overdueItems(ctx);
  const unread = ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM notifications WHERE read_at IS NULL`)?.n ?? 0;

  const counts: DashboardData['counts'] = {
    total: rows.length,
    active: count((l) => l.lifecycle === 'allocated' || l.lifecycle === 'registration_pending'),
    my_allocated: count((l) => l.lifecycle === 'allocated'),
    vakalatnama_pending: count((l) => l.lifecycle === 'allocated' && l.vakalatnama_status === 'pending_receipt'),
    jawabdawa_pending: count((l) => l.lifecycle === 'allocated' && l.jawabdawa_stage === 'sent_to_company'),
    jawabdawa_to_send: count((l) => l.lifecycle === 'allocated' && (l.jawabdawa_stage === 'pending_preparation' || l.jawabdawa_stage === 'prepared')),
    registration_pending: count((l) => l.lifecycle === 'registration_pending'),
    registration_awaiting_decision: count((l) => l.lifecycle === 'registration_pending' && l.registration_status === 'received_awaiting_decision'),
    archived: count((l) => l.lifecycle === 'archived' || l.lifecycle === 'closed'),
    overdue: overdue.length,
    unread_notifications: unread,
  };

  const items = rows.map(stripInternal);
  const recent_added = [...items].sort(byDesc((r) => r.created_at, (r) => r.case_code)).slice(0, 5);
  const recent_updated = [...items].sort(byDesc((r) => r.last_updated_at, (r) => r.case_code)).slice(0, 5);

  const recent_documents = ctx.db.all<DashboardData['recent_documents'][number]>(
    `SELECT d.id, d.case_id, c.case_code, d.file_name, dc.name AS category_name, d.uploaded_at
       FROM case_documents d
       JOIN cases c ON c.id = d.case_id
       JOIN document_categories dc ON dc.id = d.category_id
      WHERE d.deleted_at IS NULL
      ORDER BY d.uploaded_at DESC, d.id
      LIMIT 5`,
  );

  const company_distribution = ctx.db
    .all<{ company_id: string; company_name: string; active: number; total: number }>(
      `SELECT co.id AS company_id, co.name AS company_name,
              coalesce(sum(CASE WHEN c.lifecycle IN ('allocated', 'registration_pending') THEN 1 ELSE 0 END), 0) AS active,
              count(c.id) AS total
         FROM companies co LEFT JOIN cases c ON c.company_id = co.id
        GROUP BY co.id, co.name`,
    )
    .sort((a, b) => b.total - a.total || compareText(a.company_name, b.company_name));

  return { counts, recent_added, recent_updated, recent_documents, overdue: overdue.slice(0, 20), company_distribution, kpis: dashboardKpis(ctx) };
}

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const t = y * 12 + (m - 1) + delta;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}

/** Month KPIs over IST calendar months (created / closed / archived timestamps are stored in UTC). */
export function dashboardKpis(ctx: Ctx): DashboardKpis {
  const month = todayIst(ctx.now()).slice(0, 7);
  const months = Array.from({ length: 6 }, (_, i) => shiftMonth(month, i - 5));
  const newBy = new Map<string, number>();
  const doneBy = new Map<string, number>();
  const bump = (m: Map<string, number>, ts: string | null) => {
    if (!ts) return;
    const k = istDate(ts).slice(0, 7);
    m.set(k, (m.get(k) ?? 0) + 1);
  };
  const cases = ctx.db.all<{ created_at: string; closed_at: string | null; archived_at: string | null; lifecycle: string }>(
    `SELECT created_at, closed_at, archived_at, lifecycle FROM cases`,
  );
  for (const c of cases) {
    bump(newBy, c.created_at);
    if (c.lifecycle === 'closed') bump(doneBy, c.closed_at);
    else if (c.lifecycle === 'archived') bump(doneBy, c.archived_at);
  }
  const docs = ctx.db.all<{ uploaded_at: string }>(`SELECT uploaded_at FROM case_documents WHERE deleted_at IS NULL`);
  const documents_this_month = docs.filter((d) => istDate(d.uploaded_at).slice(0, 7) === month).length;
  const last = shiftMonth(month, -1);
  return {
    month,
    new_this_month: newBy.get(month) ?? 0,
    new_last_month: newBy.get(last) ?? 0,
    completed_this_month: doneBy.get(month) ?? 0,
    completed_last_month: doneBy.get(last) ?? 0,
    documents_this_month,
    monthly: months.map((m) => ({ month: m, new_cases: newBy.get(m) ?? 0, completed: doneBy.get(m) ?? 0 })),
  };
}
