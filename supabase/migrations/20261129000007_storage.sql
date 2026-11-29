-- =============================================================================
-- Storage: private bucket for case documents.
-- Object names: <owner_id>/<case_id>/<uuid>-<safe_file_name>
-- =============================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'case-documents',
  'case-documents',
  false,
  26214400, -- 25 MiB
  array[
    'application/pdf',
    'image/jpeg',
    'image/png',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ]
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create policy "case_documents_select_own_folder" on storage.objects
  for select to authenticated
  using (bucket_id = 'case-documents' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "case_documents_insert_own_folder" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'case-documents' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "case_documents_update_own_folder" on storage.objects
  for update to authenticated
  using (bucket_id = 'case-documents' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'case-documents' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "case_documents_delete_own_folder" on storage.objects
  for delete to authenticated
  using (bucket_id = 'case-documents' and (storage.foldername(name))[1] = (select auth.uid())::text);
