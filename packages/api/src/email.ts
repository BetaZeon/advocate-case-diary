/**
 * Email reminders (engine email methods) + pure helpers that build Gmail / mailto URLs.
 * The app never sends mail: the UI opens the prepared draft in Gmail (or the mail app) and then calls logEmailPrepared.
 */
import type {
  EmailContact,
  EmailContactInput,
  EmailDraft,
  EmailTemplate,
  EmailTemplateInput,
  EmailTemplatePurpose,
  JawabdawaPendingCompany,
} from '@cms/shared';
import type { CmsClient } from './client';
import { call } from './internal';

// ---------------------------------------------------------------- contacts

export interface EmailContactListParams {
  /** A company id: that company's contacts (+ global ones with includeGlobal). null: only global. Omitted: all. */
  companyId?: string | null;
  includeGlobal?: boolean;
}

/** Saved email contacts, sorted by name/email (engine `list_email_contacts`). */
export async function listEmailContacts(client: CmsClient, params: EmailContactListParams = {}): Promise<EmailContact[]> {
  const args: { company_id?: string | null; include_global?: boolean } = {};
  if (params.companyId !== undefined) args.company_id = params.companyId;
  if (params.includeGlobal !== undefined) args.include_global = params.includeGlobal;
  return call(client, 'list_email_contacts', args);
}

/** VALIDATION 'Enter a valid email address.'; DUPLICATE 'This email is already saved for this company.' */
export async function createEmailContact(client: CmsClient, input: EmailContactInput): Promise<EmailContact> {
  return call(client, 'create_email_contact', { input });
}

export async function updateEmailContact(client: CmsClient, id: string, patch: Partial<EmailContactInput>): Promise<EmailContact> {
  return call(client, 'update_email_contact', { id, patch });
}

export async function deleteEmailContact(client: CmsClient, id: string): Promise<void> {
  await call(client, 'delete_email_contact', { id });
}

// ---------------------------------------------------------------- templates

/** Templates, default first, then by name. */
export async function listEmailTemplates(client: CmsClient, purpose?: EmailTemplatePurpose): Promise<EmailTemplate[]> {
  return call(client, 'list_email_templates', { purpose });
}

export async function createEmailTemplate(client: CmsClient, input: EmailTemplateInput): Promise<EmailTemplate> {
  return call(client, 'create_email_template', { input });
}

export async function updateEmailTemplate(client: CmsClient, id: string, patch: Partial<EmailTemplateInput>): Promise<EmailTemplate> {
  return call(client, 'update_email_template', { id, patch });
}

/** VALIDATION 'Keep at least one template.' for the last template of a purpose. */
export async function deleteEmailTemplate(client: CmsClient, id: string): Promise<void> {
  await call(client, 'delete_email_template', { id });
}

// ---------------------------------------------------------------- jawabdawa pending reminders

/** Companies with Jawabdawa Pending cases, most cases first. */
export async function listJawabdawaPendingByCompany(client: CmsClient): Promise<JawabdawaPendingCompany[]> {
  return call(client, 'list_jawabdawa_pending_by_company', {});
}

export interface PrepareReminderParams {
  companyId: string;
  templateId?: string;
  /** Defaults to all of the company's Jawabdawa Pending cases. */
  caseIds?: string[];
}

/** Builds the reminder draft (fresh reference each call). Read-only: nothing is recorded until logEmailPrepared. */
export async function prepareJawabdawaReminder(client: CmsClient, params: PrepareReminderParams): Promise<EmailDraft> {
  return call(client, 'prepare_jawabdawa_reminder', { company_id: params.companyId, template_id: params.templateId, case_ids: params.caseIds });
}

export interface LogEmailPreparedParams {
  caseIds: string[];
  reference: string;
  subject: string;
  templateName: string;
  to: string[];
  cc: string[];
  bcc: string[];
  attachmentCount: number;
}

/** Records "Reminder email prepared" in each case's history (event 'email_prepared'). */
export async function logEmailPrepared(client: CmsClient, p: LogEmailPreparedParams): Promise<void> {
  await call(client, 'log_email_prepared', {
    case_ids: p.caseIds,
    reference: p.reference,
    subject: p.subject,
    template_name: p.templateName,
    to: p.to,
    cc: p.cc,
    bcc: p.bcc,
    attachment_count: p.attachmentCount,
  });
}

// ---------------------------------------------------------------- URL helpers (pure)

export interface ComposeParams {
  to?: readonly string[];
  cc?: readonly string[];
  bcc?: readonly string[];
  subject?: string;
  body?: string;
}

const joinAddresses = (list?: readonly string[]) => (list ?? []).map((a) => a.trim()).filter(Boolean).join(',');
const crlf = (s: string) => s.replace(/\r\n|\r|\n/g, '\r\n');

/** encodeURIComponent for one address, keeping '@' literal (allowed in mailto path and query, RFC 6068 / 3986). */
const encAddr = (a: string) => encodeURIComponent(a).replace(/%40/g, '@');
const addrList = (list?: readonly string[]) => (list ?? []).map((a) => a.trim()).filter(Boolean).map(encAddr).join(',');

/**
 * RFC 6068 mailto: URL. To goes in the path; addresses are comma-joined (each one percent-encoded), every other value
 * is encodeURIComponent-ed and line breaks become %0D%0A. Empty params are omitted.
 */
export function buildMailtoUrl(p: ComposeParams): string {
  const q: string[] = [];
  const cc = addrList(p.cc);
  const bcc = addrList(p.bcc);
  if (cc) q.push(`cc=${cc}`);
  if (bcc) q.push(`bcc=${bcc}`);
  if (p.subject) q.push(`subject=${encodeURIComponent(p.subject)}`);
  if (p.body) q.push(`body=${encodeURIComponent(crlf(p.body))}`);
  return `mailto:${addrList(p.to)}${q.length ? `?${q.join('&')}` : ''}`;
}

/** Gmail web compose window: https://mail.google.com/mail/?view=cm&fs=1&to=..&cc=..&bcc=..&su=..&body=.. */
export function buildGmailComposeUrl(p: ComposeParams): string {
  const q = ['view=cm', 'fs=1'];
  const add = (k: string, v: string) => {
    if (v) q.push(`${k}=${encodeURIComponent(v)}`);
  };
  add('to', joinAddresses(p.to));
  add('cc', joinAddresses(p.cc));
  add('bcc', joinAddresses(p.bcc));
  add('su', p.subject ?? '');
  add('body', p.body ?? '');
  return `https://mail.google.com/mail/?${q.join('&')}`;
}

/** Gmail search (e.g. a reference code, to find replies). */
export function gmailSearchUrl(query: string): string {
  return `https://mail.google.com/mail/u/0/#search/${encodeURIComponent(query)}`;
}
