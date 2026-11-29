-- =============================================================================
-- Clients may not hard-delete cases or any audit-bearing row.
--
-- Deleting a case cascaded to its tracking rows, case_activity, case_documents and notifications,
-- silently destroying the audit trail. Cases are archived/closed instead (archive_case / close_case).
-- Only these remain client-deletable:
--   * companies            (FK cases.company_id ON DELETE RESTRICT blocks deleting a company in use)
--   * document_categories  (own custom rows; FK case_documents.category_id ON DELETE RESTRICT)
-- service_role (edge functions, maintenance) keeps full access.
-- =============================================================================

drop policy if exists cases_delete_own on public.cases;

revoke delete, truncate on
  public.cases,
  public.vakalatnama_tracking,
  public.jawabdawa_tracking,
  public.registration_tracking,
  public.case_documents,
  public.case_activity,
  public.notifications,
  public.profiles,
  public.app_settings
from public, anon, authenticated;

-- Defence in depth: no client-facing DELETE policy may exist on audit tables even if a grant is
-- re-added by mistake later (RLS then filters every row out, so a DELETE affects 0 rows).
do $$
declare
  p record;
begin
  for p in
    select schemaname, tablename, policyname
      from pg_policies
     where schemaname = 'public'
       and cmd in ('DELETE', 'ALL')
       and tablename in ('cases', 'vakalatnama_tracking', 'jawabdawa_tracking', 'registration_tracking',
                         'case_documents', 'case_activity', 'notifications', 'profiles', 'app_settings')
  loop
    execute format('drop policy %I on %I.%I', p.policyname, p.schemaname, p.tablename);
  end loop;
end;
$$;
