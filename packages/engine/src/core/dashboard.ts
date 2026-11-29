/** get_dashboard (migration 005) */
import type { CaseListItem, DashboardData, QueueKey } from '@cms/shared';
import type { Ctx } from './context';
import { AGEING_QUEUES, loadCaseList, queueRows, stripInternal } from './caselist';
import { todayIst } from './ist';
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

  return { counts, recent_added, recent_updated, recent_documents, overdue: overdue.slice(0, 20), company_distribution };
}
