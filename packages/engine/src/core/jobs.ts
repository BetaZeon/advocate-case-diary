/** Background jobs: overdue notifications (migration 012), trash purge (010) and orphan file sweep (015). */
import { TRASH_RETENTION_DAYS, type DailyJobsResult } from '@cms/shared';
import type { Ctx } from './context';
import { AGEING_QUEUES, loadCaseList, queueRows } from './caselist';
import { todayIst } from './ist';

const OVERDUE: Record<(typeof AGEING_QUEUES)[number], { type: string; label: string }> = {
  vakalatnama_pending: { type: 'overdue_vakalatnama', label: 'Vakalatnama' },
  jawabdawa_to_send: { type: 'overdue_jawabdawa', label: 'Jawabdawa' },
  jawabdawa_pending: { type: 'overdue_jawabdawa', label: 'Signed jawabdawa' },
  registration_pending: { type: 'overdue_registration', label: 'Registration' },
};

export const ORPHAN_MIN_AGE_MS = 24 * 3600_000;

/** generate_overdue_notifications(): idempotent per case, queue type and IST day (dedupe_key). */
export function generateOverdueNotifications(ctx: Ctx, now: Date): number {
  const today = todayIst(now);
  const nowIso = now.toISOString();
  return ctx.write(() => {
    const rows = loadCaseList(ctx);
    let created = 0;
    for (const q of AGEING_QUEUES) {
      const { type, label } = OVERDUE[q];
      for (const v of queueRows(ctx, q, rows, today)) {
        if (!v.is_overdue) continue;
        created += ctx.db.run(
          `INSERT OR IGNORE INTO notifications (id, owner_id, case_id, type, title, body, dedupe_key, read_at, created_at)
           SELECT ?, c.owner_id, c.id, ?, ?, ?, ?, NULL, ? FROM cases c WHERE c.id = ?`,
          [
            ctx.uuid(),
            type,
            `${label} overdue: ${v.case_code}`,
            `${v.case_title} – ${label.toLowerCase()} pending for ${v.days_pending} days`,
            `${type}:${v.id}:${today}`,
            nowIso,
            v.id,
          ],
        ).changes;
      }
    }
    return created;
  });
}

/** purge_expired_documents(): deletes rows trashed more than TRASH_RETENTION_DAYS ago; returns their storage paths. */
export function purgeExpiredDocuments(ctx: Ctx, now: Date): string[] {
  const cutoff = new Date(now.getTime() - TRASH_RETENTION_DAYS * 86_400_000).toISOString();
  return ctx.write(() => {
    const rows = ctx.db.all<{ id: string; storage_path: string }>(
      `SELECT id, storage_path FROM case_documents WHERE deleted_at IS NOT NULL AND deleted_at < ?`,
      [cutoff],
    );
    for (const r of rows) ctx.db.run(`DELETE FROM case_documents WHERE id = ?`, [r.id]);
    return rows.map((r) => r.storage_path);
  });
}

/** Deletes stored files that have no case_documents row (trashed rows count) and are older than 24 h (when mtime is known). */
export async function sweepOrphanFiles(ctx: Ctx, now: Date, minAgeMs = ORPHAN_MIN_AGE_MS): Promise<string[]> {
  if (!ctx.files.mtimeMs) return [];
  let keys: string[];
  try {
    keys = await ctx.files.listKeys();
  } catch {
    return [];
  }
  const known = new Set(ctx.db.all<{ storage_path: string }>(`SELECT storage_path FROM case_documents`).map((r) => r.storage_path));
  const removed: string[] = [];
  for (const key of keys) {
    if (known.has(key)) continue;
    let mtime: number | null = null;
    try {
      mtime = await ctx.files.mtimeMs(key);
    } catch {
      mtime = null;
    }
    if (mtime === null || mtime > now.getTime() - minAgeMs) continue;
    // re-check: an upload may have registered the key meanwhile
    if (ctx.db.get(`SELECT 1 AS x FROM case_documents WHERE storage_path = ?`, [key])) continue;
    try {
      await ctx.files.delete(key);
      removed.push(key);
    } catch {
      /* try again tomorrow */
    }
  }
  return removed;
}

export async function runDailyJobs(ctx: Ctx, opts: { now?: Date } = {}): Promise<DailyJobsResult & { orphans_removed: number; storage_errors: number }> {
  const now = opts.now ?? ctx.now();
  const overdue = generateOverdueNotifications(ctx, now);
  const purged = purgeExpiredDocuments(ctx, now);
  let storageErrors = 0;
  for (const key of purged) {
    try {
      await ctx.files.delete(key);
    } catch {
      storageErrors++;
    }
  }
  const orphans = await sweepOrphanFiles(ctx, now);
  return { overdue_created: overdue, documents_purged: purged.length, orphans_removed: orphans.length, storage_errors: storageErrors };
}
