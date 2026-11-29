-- =============================================================================
-- Documents: trust storage, not the client.
--
-- register_document now requires the uploaded object to exist in storage.objects
-- (bucket 'case-documents', name = p_storage_path) and takes size / MIME type from the object's
-- metadata (`size`, `mimetype`) when present; the client-supplied values are only a fallback.
--
-- list_orphan_storage_objects(p_older_than) lists objects in 'case-documents' that have no
-- case_documents row (trashed rows count as matches) and are older than p_older_than, so the
-- purge-trash edge function can delete uploads whose registration never completed.
-- =============================================================================

create or replace function public.register_document(
  p_case_id uuid, p_category_id uuid, p_file_name text, p_storage_path text, p_mime_type text, p_size_bytes bigint
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  s private.case_state := private.lock_case(p_case_id);
  v_cat_code text;
  v_cat_name text;
  v_file text := private.clean(p_file_name);
  v_path text := private.clean(p_storage_path);
  v_meta jsonb;
  v_mime text;
  v_size bigint;
  v_id uuid;
begin
  select dc.code, dc.name into v_cat_code, v_cat_name
    from public.document_categories dc
   where dc.id = p_category_id and (dc.owner_id is null or dc.owner_id = s.owner_id);
  if not found then
    raise exception using errcode = 'P0001', message = format('NOT_FOUND: document category %s', coalesce(p_category_id::text, 'null'));
  end if;

  if v_file is null or length(v_file) > 255 then
    raise exception using errcode = 'P0001', message = 'VALIDATION: file_name is required (max 255 characters)';
  end if;
  if v_path is null
     or left(v_path, length(s.owner_id::text || '/' || p_case_id::text || '/')) <> s.owner_id::text || '/' || p_case_id::text || '/'
     or length(v_path) <= length(s.owner_id::text || '/' || p_case_id::text || '/')
     or v_path like '%..%' then
    raise exception using errcode = 'P0001', message = 'VALIDATION: storage_path must start with <owner_id>/<case_id>/';
  end if;

  select coalesce(o.metadata, '{}'::jsonb) into v_meta
    from storage.objects o
   where o.bucket_id = 'case-documents' and o.name = v_path;
  if not found then
    raise exception using errcode = 'P0001', message = 'VALIDATION: uploaded file not found';
  end if;

  -- storage metadata wins over the client's claims
  v_mime := coalesce(private.clean(split_part(v_meta ->> 'mimetype', ';', 1)), p_mime_type);
  v_size := case when (v_meta ->> 'size') ~ '^[0-9]{1,18}$' then (v_meta ->> 'size')::bigint else p_size_bytes end;

  if v_mime is null or v_mime not in (
    'application/pdf', 'image/jpeg', 'image/png', 'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ) then
    raise exception using errcode = 'P0001', message = format('VALIDATION: file type %s is not allowed', coalesce(v_mime, 'null'));
  end if;
  if v_size is null or v_size <= 0 or v_size > 25 * 1024 * 1024 then
    raise exception using errcode = 'P0001', message = 'VALIDATION: file size must be between 1 byte and 25 MB';
  end if;

  begin
    insert into public.case_documents (owner_id, case_id, category_id, file_name, storage_path, mime_type, size_bytes)
    values (s.owner_id, p_case_id, p_category_id, v_file, v_path, v_mime, v_size)
    returning id into v_id;
  exception when unique_violation then
    raise exception using errcode = 'P0001', message = 'VALIDATION: storage_path is already registered';
  end;

  perform private.log_activity(s.owner_id, p_case_id, 'document_uploaded',
    format('Document uploaded: %s (%s)', v_file, v_cat_name),
    jsonb_build_object('document_id', v_id, 'file_name', v_file, 'category_id', p_category_id,
                       'category_name', v_cat_name, 'mime_type', v_mime, 'size_bytes', v_size));

  if v_cat_code = 'jawabdawa_draft' and s.lifecycle = 'allocated' and s.jawabdawa_stage = 'pending_preparation' then
    update public.jawabdawa_tracking set stage = 'prepared', prepared_at = now() where case_id = p_case_id;
    perform private.log_activity(s.owner_id, p_case_id, 'jawabdawa_prepared',
      format('Jawabdawa marked prepared (draft uploaded: %s)', v_file),
      jsonb_build_object('at', now(), 'auto', true, 'document_id', v_id,
                         'from', 'pending_preparation', 'to', 'prepared'));
  end if;

  return v_id;
end;
$$;

revoke all on function public.register_document(uuid, uuid, text, text, text, bigint) from public, anon;
grant execute on function public.register_document(uuid, uuid, text, text, text, bigint) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Orphan sweep (service_role only)
-- ---------------------------------------------------------------------------
create or replace function public.list_orphan_storage_objects(p_older_than interval default interval '24 hours')
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select o.name
    from storage.objects o
   where o.bucket_id = 'case-documents'
     and o.created_at < now() - greatest(coalesce(p_older_than, interval '24 hours'), interval '0 seconds')
     and not exists (select 1 from public.case_documents d where d.storage_path = o.name)
   order by o.created_at, o.name
$$;

revoke all on function public.list_orphan_storage_objects(interval) from public, anon, authenticated;
grant execute on function public.list_orphan_storage_objects(interval) to service_role;
