-- =============================================================================
-- Row Level Security + table privileges
--
-- Model:
--   * Every public table has RLS enabled; policies restrict rows to owner_id = auth.uid().
--   * Clients (role `authenticated`) may write directly ONLY to: companies (CRUD),
--     document_categories (own custom rows), profiles (full_name, phone), app_settings (thresholds).
--   * cases, the 3 tracking tables, case_documents, case_activity and notifications are
--     read-only for clients. All state changes go through SECURITY DEFINER RPCs that
--     check owner_id = auth.uid() explicitly (see 20261129000005_functions.sql).
--   * anon has no access to any table.
-- =============================================================================

-- Remove Supabase's default broad grants, then grant precisely.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

alter table public.profiles             enable row level security;
alter table public.app_settings         enable row level security;
alter table public.companies            enable row level security;
alter table public.cases                enable row level security;
alter table public.vakalatnama_tracking enable row level security;
alter table public.jawabdawa_tracking   enable row level security;
alter table public.registration_tracking enable row level security;
alter table public.document_categories  enable row level security;
alter table public.case_documents       enable row level security;
alter table public.case_activity        enable row level security;
alter table public.notifications        enable row level security;

-- ---------- profiles: own row only ----------
grant select on public.profiles to authenticated;
grant update (full_name, phone) on public.profiles to authenticated;
create policy profiles_select_own on public.profiles
  for select to authenticated using (id = (select auth.uid()));
create policy profiles_update_own on public.profiles
  for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- ---------- app_settings: own row only ----------
grant select on public.app_settings to authenticated;
grant update (vakalatnama_days, jawabdawa_sent_days, registration_days) on public.app_settings to authenticated;
create policy app_settings_select_own on public.app_settings
  for select to authenticated using (owner_id = (select auth.uid()));
create policy app_settings_update_own on public.app_settings
  for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

-- ---------- companies: full CRUD on own rows ----------
grant select, delete on public.companies to authenticated;
grant insert (name, address, contact_person, contact_number, email, office_address, remarks, status)
  on public.companies to authenticated;
grant update (name, address, contact_person, contact_number, email, office_address, remarks, status)
  on public.companies to authenticated;
create policy companies_select_own on public.companies
  for select to authenticated using (owner_id = (select auth.uid()));
create policy companies_insert_own on public.companies
  for insert to authenticated with check (owner_id = (select auth.uid()));
create policy companies_update_own on public.companies
  for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy companies_delete_own on public.companies
  for delete to authenticated using (owner_id = (select auth.uid()));

-- ---------- cases: read + delete own; create/update/transition via RPCs ----------
grant select, delete on public.cases to authenticated;
create policy cases_select_own on public.cases
  for select to authenticated using (owner_id = (select auth.uid()));
create policy cases_delete_own on public.cases
  for delete to authenticated using (owner_id = (select auth.uid()));

-- ---------- tracking tables: read-only for clients ----------
grant select on public.vakalatnama_tracking, public.jawabdawa_tracking, public.registration_tracking to authenticated;
create policy vakalatnama_tracking_select_own on public.vakalatnama_tracking
  for select to authenticated using (owner_id = (select auth.uid()));
create policy jawabdawa_tracking_select_own on public.jawabdawa_tracking
  for select to authenticated using (owner_id = (select auth.uid()));
create policy registration_tracking_select_own on public.registration_tracking
  for select to authenticated using (owner_id = (select auth.uid()));

-- ---------- document_categories: system rows readable by all users; own custom rows CRUD ----------
grant select, delete on public.document_categories to authenticated;
grant insert (name, sort_order) on public.document_categories to authenticated;
grant update (name, sort_order) on public.document_categories to authenticated;
create policy document_categories_select on public.document_categories
  for select to authenticated using (owner_id is null or owner_id = (select auth.uid()));
create policy document_categories_insert_own on public.document_categories
  for insert to authenticated with check (owner_id = (select auth.uid()) and code is null);
create policy document_categories_update_own on public.document_categories
  for update to authenticated using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()) and code is null);
create policy document_categories_delete_own on public.document_categories
  for delete to authenticated using (owner_id = (select auth.uid()));

-- ---------- case_documents: read-only (register/update/delete via RPCs) ----------
grant select on public.case_documents to authenticated;
create policy case_documents_select_own on public.case_documents
  for select to authenticated using (owner_id = (select auth.uid()));

-- ---------- case_activity: read-only ----------
grant select on public.case_activity to authenticated;
create policy case_activity_select_own on public.case_activity
  for select to authenticated using (owner_id = (select auth.uid()));

-- ---------- notifications: read-only (mark read via RPCs) ----------
grant select on public.notifications to authenticated;
create policy notifications_select_own on public.notifications
  for select to authenticated using (owner_id = (select auth.uid()));

-- service_role (edge functions) keeps full access; it bypasses RLS.
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
