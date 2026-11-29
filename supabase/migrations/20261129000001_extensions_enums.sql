-- =============================================================================
-- Extensions + enum types
-- Enum values MUST match packages/shared/src/enums.ts (same names, same order).
-- =============================================================================

create extension if not exists pgcrypto with schema extensions;
create extension if not exists pg_trgm with schema extensions;
create extension if not exists pg_cron;

-- Internal helper schema (not exposed through PostgREST).
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
-- authenticated needs USAGE only to call the label helper used by security-invoker read RPCs.
grant usage on schema private to authenticated, service_role;

create type public.case_lifecycle as enum ('allocated', 'registration_pending', 'closed', 'archived');

create type public.vakalatnama_status as enum ('pending_receipt', 'received');

create type public.jawabdawa_stage as enum ('pending_preparation', 'prepared', 'sent_to_company', 'signed_received');

create type public.registration_status as enum (
  'not_sent', 'sent', 'received_awaiting_decision', 'transferred', 'assigned_to_other'
);

create type public.close_reason as enum ('disposed', 'settled', 'withdrawn', 'other');

create type public.archive_reason as enum ('assigned_to_other_advocate', 'no_longer_required', 'other');

create type public.company_status as enum ('active', 'inactive');

create type public.activity_event as enum (
  'case_created',
  'case_updated',
  'vakalatnama_received',
  'jawabdawa_prepared',
  'jawabdawa_sent',
  'jawabdawa_received',
  'registration_sent',
  'registration_received',
  'transferred_to_allocated',
  'assigned_to_other_advocate',
  'case_archived',
  'case_closed',
  'case_restored',
  'document_uploaded',
  'document_updated',
  'document_deleted',
  'document_restored'
);

create type public.notification_type as enum (
  'case_added',
  'vakalatnama_received',
  'jawabdawa_received',
  'jawabdawa_sent',
  'registration_sent',
  'registration_received',
  'transferred_to_allocated',
  'case_archived',
  'overdue_vakalatnama',
  'overdue_jawabdawa',
  'overdue_registration'
);
