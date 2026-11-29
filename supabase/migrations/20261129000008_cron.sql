-- =============================================================================
-- Scheduled jobs (pg_cron). 00:30 UTC ~= 06:00 IST.
-- cron.schedule with a job name upserts, so re-running is safe.
-- The trash purge needs the Storage API (object deletion) and is run by the
-- `purge-trash` edge function, which calls public.purge_expired_documents().
-- =============================================================================

select cron.schedule(
  'generate-overdue-notifications',
  '30 0 * * *',
  $$select public.generate_overdue_notifications();$$
);
