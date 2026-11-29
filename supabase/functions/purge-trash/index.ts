/**
 * POST /functions/v1/purge-trash   (verify_jwt = false — this function does its own, stricter check)
 * Authorization: Bearer <service role key>   — anything else → 401
 * Deletes case_documents rows soft-deleted more than 30 days ago (rpc purge_expired_documents, service_role only)
 * and removes the matching objects from the `case-documents` bucket in batches of 100.
 * Then sweeps orphans: objects with no case_documents row (rpc list_orphan_storage_objects, service_role only),
 * i.e. uploads whose register_document never completed, older than 24 hours.
 * Optional body: { orphan_min_age_seconds?: number }  (default 86400; tests use a smaller value)
 * → 200 { purged: number, orphans_removed: number, storage_errors: { paths: string[], message: string }[] }
 * Scheduled daily by pg_cron + pg_net (migration 20261129000010_cron_purge.sql).
 */
import { handlePreflight } from '../_shared/cors.ts';
import { bearerToken, errorResponse, json, methodNotAllowed, safeEqual } from '../_shared/http.ts';
import { adminClient, serviceKeys } from '../_shared/supabase.ts';

const BUCKET = 'case-documents';
const BATCH = 100;
const DEFAULT_ORPHAN_AGE_SECONDS = 24 * 60 * 60;

/** setof text → array of strings (PostgREST may also return [{ fn: '...' }]). */
function textRows(data: unknown, fn: string): string[] {
  return ((data ?? []) as unknown[])
    .map((r) => (typeof r === 'string' ? r : (r as Record<string, unknown>)?.[fn]))
    .filter((p): p is string => typeof p === 'string' && p.length > 0);
}

Deno.serve(async (req) => {
  const pre = handlePreflight(req);
  if (pre) return pre;
  if (req.method !== 'POST') return methodNotAllowed();

  const token = bearerToken(req);
  const keys = serviceKeys();
  // evaluate every comparison (no early exit) to keep timing independent of which key matched
  const authorised = !!token && keys.reduce((ok, k) => safeEqual(token, k) || ok, false);
  if (!authorised) return errorResponse(401, 'UNAUTHORIZED');

  const body = (await req.json().catch(() => null)) as { orphan_min_age_seconds?: unknown } | null;
  const rawAge = body?.orphan_min_age_seconds;
  const orphanAge =
    typeof rawAge === 'number' && Number.isFinite(rawAge) && rawAge >= 0 ? Math.floor(rawAge) : DEFAULT_ORPHAN_AGE_SECONDS;

  const admin = adminClient();
  const { data, error } = await admin.rpc('purge_expired_documents');
  if (error) {
    console.error('purge_expired_documents failed', error);
    return errorResponse(500, 'PURGE_FAILED', { detail: error.message });
  }
  const paths = textRows(data, 'purge_expired_documents');

  const storage_errors: { paths: string[]; message: string }[] = [];
  const removeAll = async (list: string[]): Promise<number> => {
    let removed = 0;
    for (let i = 0; i < list.length; i += BATCH) {
      const batch = list.slice(i, i + BATCH);
      const { error: rmErr } = await admin.storage.from(BUCKET).remove(batch);
      if (rmErr) storage_errors.push({ paths: batch, message: rmErr.message });
      else removed += batch.length;
    }
    return removed;
  };
  await removeAll(paths);

  // Orphan sweep. Listed after the purge, so objects whose rows were just purged (and whose removal
  // failed above) are retried here too.
  let orphans_removed = 0;
  const { data: orphanData, error: orphanErr } = await admin.rpc('list_orphan_storage_objects', {
    p_older_than: `${orphanAge} seconds`,
  });
  if (orphanErr) {
    console.error('list_orphan_storage_objects failed', orphanErr);
    storage_errors.push({ paths: [], message: `orphan listing failed: ${orphanErr.message}` });
  } else {
    orphans_removed = await removeAll(textRows(orphanData, 'list_orphan_storage_objects'));
  }

  // Rows are already deleted at this point; objects whose removal failed are reported (and logged)
  // so they can be cleaned up manually — they are unreachable by clients because the rows are gone.
  if (storage_errors.length) console.error('purge-trash storage errors', JSON.stringify(storage_errors));
  console.log(
    `purge-trash: purged ${paths.length} document(s), removed ${orphans_removed} orphan object(s), ${storage_errors.length} storage error batch(es)`,
  );
  return json({ purged: paths.length, orphans_removed, storage_errors });
});
