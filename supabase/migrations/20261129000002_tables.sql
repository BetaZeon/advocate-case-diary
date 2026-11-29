-- =============================================================================
-- Tables (contract: packages/shared/src/contract.ts)
-- =============================================================================

-- ---------- profiles ----------
create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  full_name   text,
  email       text,
  phone       text unique,
  created_at  timestamptz not null default now()
);

-- ---------- app_settings ----------
create table public.app_settings (
  owner_id             uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  vakalatnama_days     integer not null default 15 check (vakalatnama_days between 1 and 365),
  jawabdawa_sent_days  integer not null default 10 check (jawabdawa_sent_days between 1 and 365),
  registration_days    integer not null default 30 check (registration_days between 1 and 365),
  updated_at           timestamptz not null default now()
);

-- ---------- companies ----------
create table public.companies (
  id              uuid primary key default gen_random_uuid(),
  owner_id        uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name            text not null check (length(btrim(name)) between 2 and 200),
  address         text,
  contact_person  text,
  contact_number  text,
  email           text,
  office_address  text,
  remarks         text,
  status          public.company_status not null default 'active',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create unique index companies_owner_name_uniq on public.companies (owner_id, lower(btrim(name)));
create index companies_name_trgm on public.companies using gin (name extensions.gin_trgm_ops);

-- ---------- cases ----------
create sequence public.case_code_seq as bigint start 1;

create table public.cases (
  id                   uuid primary key default gen_random_uuid(),
  owner_id             uuid not null default auth.uid() references auth.users (id) on delete cascade,
  case_code            text not null unique check (case_code ~ '^CMS-[0-9]{4}-[0-9]{5,}$'),
  company_id           uuid not null references public.companies (id) on delete restrict,
  appointment_ref_no   text,
  appointment_date     date not null,
  case_number          text,
  case_type            text,
  case_title           text not null,
  court_name           text,
  district             text,
  state                text,
  claimant_name        text not null,
  opposite_party_name  text,
  insurance_company    text,
  policy_number        text,
  claim_number         text,
  accident_date        date,
  vehicle_reg_no       text,
  claim_amount         numeric(14, 2) check (claim_amount is null or claim_amount >= 0),
  description          text,
  remarks              text,
  lifecycle            public.case_lifecycle not null default 'allocated',
  previous_lifecycle   public.case_lifecycle,
  close_reason         public.close_reason,
  archive_reason       public.archive_reason,
  status_note          text,
  closed_at            timestamptz,
  archived_at          timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create index cases_owner_lifecycle_idx on public.cases (owner_id, lifecycle);
create index cases_company_idx on public.cases (company_id);
create index cases_appointment_date_idx on public.cases (owner_id, appointment_date);
create index cases_created_at_idx on public.cases (owner_id, created_at desc);
create index cases_dup_ref_idx on public.cases (company_id, lower(btrim(appointment_ref_no))) where appointment_ref_no is not null;
create index cases_dup_claim_idx on public.cases (company_id, lower(btrim(claim_number))) where claim_number is not null;
-- trigram search
create index cases_case_code_trgm on public.cases using gin (case_code extensions.gin_trgm_ops);
create index cases_case_number_trgm on public.cases using gin (case_number extensions.gin_trgm_ops);
create index cases_case_title_trgm on public.cases using gin (case_title extensions.gin_trgm_ops);
create index cases_claimant_trgm on public.cases using gin (claimant_name extensions.gin_trgm_ops);
create index cases_opposite_party_trgm on public.cases using gin (opposite_party_name extensions.gin_trgm_ops);
create index cases_claim_number_trgm on public.cases using gin (claim_number extensions.gin_trgm_ops);
create index cases_vehicle_trgm on public.cases using gin (vehicle_reg_no extensions.gin_trgm_ops);

-- ---------- tracking tables (1:1 with cases) ----------
create table public.vakalatnama_tracking (
  case_id       uuid primary key references public.cases (id) on delete cascade,
  owner_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  status        public.vakalatnama_status not null default 'pending_receipt',
  received_at   timestamptz,
  courier_name  text,
  courier_ref   text,
  remarks       text,
  updated_at    timestamptz not null default now()
);
create index vakalatnama_tracking_owner_status_idx on public.vakalatnama_tracking (owner_id, status);

create table public.jawabdawa_tracking (
  case_id                uuid primary key references public.cases (id) on delete cascade,
  owner_id               uuid not null default auth.uid() references auth.users (id) on delete cascade,
  stage                  public.jawabdawa_stage not null default 'pending_preparation',
  prepared_at            timestamptz,
  sent_at                timestamptz,
  received_at            timestamptz,
  sent_courier_name      text,
  sent_courier_ref       text,
  received_courier_name  text,
  received_courier_ref   text,
  remarks                text,
  updated_at             timestamptz not null default now()
);
create index jawabdawa_tracking_owner_stage_idx on public.jawabdawa_tracking (owner_id, stage);

create table public.registration_tracking (
  case_id        uuid primary key references public.cases (id) on delete cascade,
  owner_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  status         public.registration_status not null default 'not_sent',
  sent_at        timestamptz,
  received_at    timestamptz,
  decided_at     timestamptz,
  decision_note  text,
  remarks        text,
  updated_at     timestamptz not null default now()
);
create index registration_tracking_owner_status_idx on public.registration_tracking (owner_id, status);

-- ---------- document categories ----------
create table public.document_categories (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid default auth.uid() references auth.users (id) on delete cascade, -- null = system
  code        text unique,
  name        text not null check (length(btrim(name)) between 1 and 100),
  sort_order  integer not null default 100,
  created_at  timestamptz not null default now(),
  constraint document_categories_code_system_only check (code is null or owner_id is null)
);
create unique index document_categories_system_name_uniq on public.document_categories (lower(btrim(name))) where owner_id is null;
create unique index document_categories_owner_name_uniq on public.document_categories (owner_id, lower(btrim(name))) where owner_id is not null;

insert into public.document_categories (owner_id, code, name, sort_order) values
  (null, 'appointment_letter',   'Appointment Letter',   1),
  (null, 'vakalatnama',          'Vakalatnama',          2),
  (null, 'jawabdawa_draft',      'Jawabdawa – Draft',    3),
  (null, 'jawabdawa_signed',     'Jawabdawa – Signed',   4),
  (null, 'fir',                  'FIR',                  5),
  (null, 'charge_sheet',         'Charge Sheet',         6),
  (null, 'insurance_policy',     'Insurance Policy',     7),
  (null, 'claim_form',           'Claim Form',           8),
  (null, 'medical_documents',    'Medical Documents',    9),
  (null, 'investigation_report', 'Investigation Report', 10),
  (null, 'court_orders',         'Court Orders',         11),
  (null, 'other_documents',      'Other Documents',      12);

-- ---------- case documents ----------
create table public.case_documents (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  case_id       uuid not null references public.cases (id) on delete cascade,
  category_id   uuid not null references public.document_categories (id) on delete restrict,
  file_name     text not null check (length(btrim(file_name)) between 1 and 255),
  storage_path  text not null unique,
  mime_type     text not null,
  size_bytes    bigint not null check (size_bytes >= 0),
  uploaded_at   timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  deleted_at    timestamptz
);
create index case_documents_case_idx on public.case_documents (case_id) where deleted_at is null;
create index case_documents_owner_uploaded_idx on public.case_documents (owner_id, uploaded_at desc);
create index case_documents_deleted_idx on public.case_documents (deleted_at) where deleted_at is not null;
create index case_documents_category_idx on public.case_documents (category_id);

-- ---------- case activity ----------
create table public.case_activity (
  id           bigint generated always as identity primary key,
  owner_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  case_id      uuid not null references public.cases (id) on delete cascade,
  event_type   public.activity_event not null,
  description  text not null,
  metadata     jsonb not null default '{}'::jsonb,
  occurred_at  timestamptz not null default now()
);
create index case_activity_case_idx on public.case_activity (case_id, occurred_at desc);
create index case_activity_owner_idx on public.case_activity (owner_id, occurred_at desc);

-- ---------- notifications ----------
create table public.notifications (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  case_id     uuid references public.cases (id) on delete cascade,
  type        public.notification_type not null,
  title       text not null,
  body        text,
  dedupe_key  text,
  read_at     timestamptz,
  created_at  timestamptz not null default now(),
  constraint notifications_owner_dedupe_uniq unique (owner_id, dedupe_key)
);
create index notifications_owner_created_idx on public.notifications (owner_id, created_at desc);
create index notifications_owner_unread_idx on public.notifications (owner_id) where read_at is null;
create index notifications_case_idx on public.notifications (case_id);
