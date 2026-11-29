-- =============================================================================
-- Daily trash purge: pg_cron -> pg_net -> edge function `purge-trash`.
-- 01:00 UTC ~= 06:30 IST (after the 06:00 IST overdue job).
--
-- The job reads two Vault secrets at run time:
--   project_url       e.g. https://<project-ref>.supabase.co
--   service_role_key  the project's service role key (or an sb_secret_... key)
-- Create them once per environment (see docs/DEPLOYMENT.md):
--   select vault.create_secret('https://<ref>.supabase.co', 'project_url');
--   select vault.create_secret('<service-role-key>', 'service_role_key');
-- If either secret is missing the job is a no-op (the WHERE EXISTS guard skips the HTTP call),
-- so `supabase db reset` and local development work without any secrets configured.
-- cron.schedule with a job name upserts, so re-running is safe.
-- =============================================================================

create extension if not exists pg_net;

select cron.schedule(
  'purge-trash',
  '0 1 * * *',
  $job$
  select net.http_post(
           url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url' limit 1)
                  || '/functions/v1/purge-trash',
           headers := jsonb_build_object(
             'Content-Type', 'application/json',
             'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key' limit 1)
           ),
           body := '{}'::jsonb,
           timeout_milliseconds := 60000
         )
   where exists (select 1 from vault.decrypted_secrets where name = 'project_url')
     and exists (select 1 from vault.decrypted_secrets where name = 'service_role_key');
  $job$
);
