/**
 * POST /functions/v1/purge-trash   (verify_jwt = false — this function does its own, stricter check)
 * Authorization: Bearer <service role key>   — anything else → 401
 * Deletes case_documents rows soft-deleted more than 30 days ago (rpc purge_expired_documents, service_role only)
 * and removes the matching objects from the `case-documents` bucket in batches of 100.
 * → 200 { purged: number, storage_errors: { paths: string[], message: string }[] }
 * Scheduled daily by pg_cron + pg_net (migration 20261129000010_cron_purge.sql).
 */
import { handlePreflight } from '../_shared/cors.ts';
import { bearerToken, errorResponse, json, methodNotAllowed, safeEqual } from '../_shared/http.ts';
import { adminClient, serviceKeys } from '../_shared/supabase.ts';

const BUCKET = 'case-documents';
const BATCH = 100;

Deno.serve(async (req) => {
  const pre = handlePreflight(req);
  if (pre) return pre;
  if (req.method !== 'POST') return methodNotAllowed();

  const token = bearerToken(req);
  const keys = serviceKeys();
  // evaluate every comparison (no early exit) to keep timing independent of which key matched
  const authorised = !!token && keys.reduce((ok, k) => safeEqual(token, k) || ok, false);
  if (!authorised) return errorResponse(401, 'UNAUTHORIZED');

  const admin = adminClient();
  const { data, error } = await admin.rpc('purge_expired_documents');
  if (error) {
    console.error('purge_expired_documents failed', error);
    return errorResponse(500, 'PURGE_FAILED', { detail: error.message });
  }
  // setof text → array of strings (PostgREST may also return [{ purge_expired_documents: '...' }])
  const paths = ((data ?? []) as unknown[])
    .map((r) => (typeof r === 'string' ? r : (r as Record<string, unknown>)?.purge_expired_documents))
    .filter((p): p is string => typeof p === 'string' && p.length > 0);

  const storage_errors: { paths: string[]; message: string }[] = [];
  for (let i = 0; i < paths.length; i += BATCH) {
    const batch = paths.slice(i, i + BATCH);
    const { error: rmErr } = await admin.storage.from(BUCKET).remove(batch);
    if (rmErr) storage_errors.push({ paths: batch, message: rmErr.message });
  }
  // Rows are already deleted at this point; objects whose removal failed are reported (and logged)
  // so they can be cleaned up manually — they are unreachable by clients because the rows are gone.
  if (storage_errors.length) console.error('purge-trash storage errors', JSON.stringify(storage_errors));
  console.log(`purge-trash: purged ${paths.length} document(s), ${storage_errors.length} storage error batch(es)`);
  return json({ purged: paths.length, storage_errors });
});
