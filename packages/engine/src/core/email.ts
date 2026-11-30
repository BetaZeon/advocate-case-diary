/**
 * Email reminders for "Jawabdawa Pending" cases (WS sent to the company, signed copy awaited).
 * The app never sends mail: it prepares a draft (subject/body/recipients/attachments) that the UI opens in Gmail,
 * and records "Reminder email prepared" in each case's history.
 */
import {
  EMAIL_TEMPLATE_PURPOSES,
  LOCAL_OWNER_ID,
  type EmailContact,
  type EmailContactInput,
  type EmailDraft,
  type EmailDraftAttachment,
  type EmailDraftCase,
  type EmailTemplate,
  type EmailTemplatePurpose,
  type EngineArgs,
  type EngineResult,
  type JawabdawaPendingCompany,
  type RecipientField,
} from '@cms/shared';
import { z } from 'zod';
import { EMAIL_RE } from '../db/schema';
import { queueRows, type CaseListRow } from './caselist';
import { type Ctx, logActivity } from './context';
import { formatIstDate } from './ist';
import { clean, compareText, fail, parseOrThrow, parseUuid } from './util';

const RECIPIENT_FIELDS = ['to', 'cc', 'bcc'] as const;
const EMAIL_MESSAGE = 'Enter a valid email address.';
const DUP_CONTACT = 'This email is already saved for this company.';
const DUP_GLOBAL_CONTACT = 'This email is already saved in your own contacts.';

// ------------------------------------------------------------------ validation

/** Trimmed, lower-cased address; VALIDATION 'Enter a valid email address.' otherwise. */
export function normalizeEmail(v: unknown): string {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  if (s.length > 254 || !EMAIL_RE.test(s)) fail('VALIDATION', EMAIL_MESSAGE, `email: ${EMAIL_MESSAGE}`);
  return s;
}

function optText(v: unknown, field: string, max: number): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string') fail('VALIDATION', `Invalid ${field}.`, `${field}: expected text`);
  const s = clean(v);
  if (s !== null && s.length > max) fail('VALIDATION', `${capital(field)} is too long (max ${max} characters).`, `${field}: too long`);
  return s;
}

function capital(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function recipientField(v: unknown): RecipientField | null {
  if (v === null || v === undefined || v === '') return null;
  if (!(RECIPIENT_FIELDS as readonly unknown[]).includes(v)) fail('VALIDATION', 'Choose To, CC, BCC or none.', 'default_field: invalid');
  return v as RecipientField;
}

function companyIdOrNull(ctx: Ctx, v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  const id = parseUuid(v);
  if (!id || !ctx.db.get(`SELECT 1 AS x FROM companies WHERE id = ?`, [id])) fail('NOT_FOUND', 'Company not found.');
  return id;
}

// ------------------------------------------------------------------ contacts

function contactById(ctx: Ctx, id: unknown): EmailContact | undefined {
  const u = parseUuid(id);
  return u
    ? ctx.db.get<EmailContact>(
        `SELECT id, company_id, name, email, designation, default_field, created_at, updated_at FROM email_contacts WHERE id = ?`,
        [u],
      )
    : undefined;
}

function sortContacts(rows: EmailContact[]): EmailContact[] {
  return rows.sort((a, b) => compareText(a.name ?? a.email, b.name ?? b.email) || compareText(a.email, b.email) || (a.id < b.id ? -1 : 1));
}

function assertUniqueContact(ctx: Ctx, companyId: string | null, email: string, exceptId: string | null): void {
  const clash = ctx.db.get<{ id: string }>(
    `SELECT id FROM email_contacts WHERE coalesce(company_id, '') = ? AND lower(email) = ? AND id <> ?`,
    [companyId ?? '', email, exceptId ?? ''],
  );
  if (clash) fail('DUPLICATE', companyId ? DUP_CONTACT : DUP_GLOBAL_CONTACT);
}

export function listEmailContacts(ctx: Ctx, args: EngineArgs<'list_email_contacts'>): EngineResult<'list_email_contacts'> {
  const cols = `SELECT id, company_id, name, email, designation, default_field, created_at, updated_at FROM email_contacts`;
  const a = args ?? {};
  if (!('company_id' in a) || a.company_id === undefined) return sortContacts(ctx.db.all<EmailContact>(cols));
  if (a.company_id === null) return sortContacts(ctx.db.all<EmailContact>(`${cols} WHERE company_id IS NULL`));
  const id = parseUuid(a.company_id);
  if (!id) return [];
  const where = a.include_global ? `WHERE company_id = ? OR company_id IS NULL` : `WHERE company_id = ?`;
  return sortContacts(ctx.db.all<EmailContact>(`${cols} ${where}`, [id]));
}

export function createEmailContact(ctx: Ctx, args: EngineArgs<'create_email_contact'>): EngineResult<'create_email_contact'> {
  const input = (args?.input ?? {}) as Partial<EmailContactInput>;
  const email = normalizeEmail(input.email);
  const name = optText(input.name, 'name', 200);
  const designation = optText(input.designation, 'designation', 200);
  const field = recipientField(input.default_field);
  return ctx.write(() => {
    const companyId = companyIdOrNull(ctx, input.company_id);
    assertUniqueContact(ctx, companyId, email, null);
    const id = ctx.uuid();
    const now = ctx.nowIso();
    ctx.db.run(
      `INSERT INTO email_contacts (id, owner_id, company_id, name, email, designation, default_field, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, LOCAL_OWNER_ID, companyId, name, email, designation, field, now, now],
    );
    return contactById(ctx, id)!;
  });
}

export function updateEmailContact(ctx: Ctx, args: EngineArgs<'update_email_contact'>): EngineResult<'update_email_contact'> {
  const patch = (args?.patch ?? {}) as Partial<EmailContactInput>;
  const set: Record<string, string | null> = {};
  if ('email' in patch && patch.email !== undefined) set.email = normalizeEmail(patch.email);
  if ('name' in patch && patch.name !== undefined) set.name = optText(patch.name, 'name', 200);
  if ('designation' in patch && patch.designation !== undefined) set.designation = optText(patch.designation, 'designation', 200);
  if ('default_field' in patch && patch.default_field !== undefined) set.default_field = recipientField(patch.default_field);
  return ctx.write(() => {
    const cur = contactById(ctx, args?.id);
    if (!cur) fail('NOT_FOUND', 'Contact not found.');
    if ('company_id' in patch && patch.company_id !== undefined) set.company_id = companyIdOrNull(ctx, patch.company_id);
    const keys = Object.keys(set);
    if (keys.length === 0) return cur;
    const companyId = 'company_id' in set ? (set.company_id ?? null) : cur.company_id;
    const email = set.email ?? cur.email;
    assertUniqueContact(ctx, companyId, email, cur.id);
    ctx.db.run(`UPDATE email_contacts SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, [
      ...keys.map((k) => set[k] ?? null),
      ctx.nowIso(),
      cur.id,
    ]);
    return contactById(ctx, cur.id)!;
  });
}

export function deleteEmailContact(ctx: Ctx, args: EngineArgs<'delete_email_contact'>): null {
  return ctx.write(() => {
    const cur = contactById(ctx, args?.id);
    if (!cur) fail('NOT_FOUND', 'Contact not found.');
    ctx.db.run(`DELETE FROM email_contacts WHERE id = ?`, [cur.id]);
    return null;
  });
}

// ------------------------------------------------------------------ templates

type TemplateRow = Omit<EmailTemplate, 'is_default'> & { is_default: number };
const TEMPLATE_COLS = `SELECT id, name, purpose, subject, body, is_default, created_at, updated_at FROM email_templates`;

function toTemplate(r: TemplateRow): EmailTemplate {
  return { ...r, is_default: r.is_default === 1 };
}

function templateById(ctx: Ctx, id: unknown): EmailTemplate | undefined {
  const u = parseUuid(id);
  const r = u ? ctx.db.get<TemplateRow>(`${TEMPLATE_COLS} WHERE id = ?`, [u]) : undefined;
  return r ? toTemplate(r) : undefined;
}

function sortTemplates(rows: EmailTemplate[]): EmailTemplate[] {
  return rows.sort((a, b) => Number(b.is_default) - Number(a.is_default) || compareText(a.name, b.name) || (a.id < b.id ? -1 : 1));
}

const purposeSchema = z.enum(EMAIL_TEMPLATE_PURPOSES, { errorMap: () => ({ message: 'Choose what the template is for.' }) });
const templateSchema = z.object({
  name: z.string({ required_error: 'Enter a template name.' }).trim().min(1, 'Enter a template name.').max(100, 'Template name is too long (max 100 characters).'),
  purpose: purposeSchema,
  subject: z.string({ required_error: 'Enter a subject.' }).trim().min(1, 'Enter a subject.').max(500, 'Subject is too long (max 500 characters).'),
  body: z
    .string({ required_error: 'Enter the email text.' })
    .refine((s) => s.trim().length > 0, 'Enter the email text.')
    .refine((s) => s.length <= 20000, 'Email text is too long (max 20000 characters).')
    .transform((s) => s.replace(/\r\n?/g, '\n').replace(/\s+$/, '')),
  is_default: z.boolean().optional(),
});

function assertUniqueTemplateName(ctx: Ctx, purpose: string, name: string, exceptId: string | null): void {
  const clash = ctx.db
    .all<{ id: string; name: string }>(`SELECT id, name FROM email_templates WHERE purpose = ?`, [purpose])
    .some((t) => t.id !== exceptId && t.name.trim().toLowerCase() === name.trim().toLowerCase());
  if (clash) fail('DUPLICATE', 'A template with this name already exists.');
}

/** Exactly one default per purpose that has templates: `preferId` wins; else keep the current one; else the first by name. */
function normalizeDefaults(ctx: Ctx, purpose: string, preferId: string | null): void {
  const rows = sortTemplates(ctx.db.all<TemplateRow>(`${TEMPLATE_COLS} WHERE purpose = ?`, [purpose]).map(toTemplate));
  if (rows.length === 0) return;
  const winner = (preferId && rows.find((r) => r.id === preferId)) || rows.find((r) => r.is_default) || rows[0]!;
  const now = ctx.nowIso();
  for (const r of rows) {
    const want = r.id === winner.id;
    if (r.is_default !== want) ctx.db.run(`UPDATE email_templates SET is_default = ?, updated_at = ? WHERE id = ?`, [want ? 1 : 0, now, r.id]);
  }
}

export function listEmailTemplates(ctx: Ctx, args: EngineArgs<'list_email_templates'>): EngineResult<'list_email_templates'> {
  const purpose = args?.purpose;
  const rows = purpose
    ? ctx.db.all<TemplateRow>(`${TEMPLATE_COLS} WHERE purpose = ?`, [purpose])
    : ctx.db.all<TemplateRow>(TEMPLATE_COLS);
  return sortTemplates(rows.map(toTemplate));
}

export function createEmailTemplate(ctx: Ctx, args: EngineArgs<'create_email_template'>): EngineResult<'create_email_template'> {
  const v = parseOrThrow(templateSchema, args?.input);
  return ctx.write(() => {
    assertUniqueTemplateName(ctx, v.purpose, v.name, null);
    const id = ctx.uuid();
    const now = ctx.nowIso();
    ctx.db.run(
      `INSERT INTO email_templates (id, owner_id, name, purpose, subject, body, is_default, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      [id, LOCAL_OWNER_ID, v.name, v.purpose, v.subject, v.body, now, now],
    );
    normalizeDefaults(ctx, v.purpose, v.is_default ? id : null);
    return templateById(ctx, id)!;
  });
}

export function updateEmailTemplate(ctx: Ctx, args: EngineArgs<'update_email_template'>): EngineResult<'update_email_template'> {
  const patch = (args?.patch ?? {}) as Record<string, unknown>;
  const v = parseOrThrow(templateSchema.partial(), patch) as Partial<z.output<typeof templateSchema>>;
  return ctx.write(() => {
    const cur = templateById(ctx, args?.id);
    if (!cur) fail('NOT_FOUND', 'Template not found.');
    const set: Record<string, string> = {};
    for (const k of ['name', 'purpose', 'subject', 'body'] as const) if (k in patch && v[k] !== undefined) set[k] = v[k] as string;
    const purpose = (set.purpose ?? cur.purpose) as EmailTemplatePurpose;
    if (set.purpose && set.purpose !== cur.purpose) {
      const left = ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM email_templates WHERE purpose = ?`, [cur.purpose])?.n ?? 0;
      if (left <= 1) fail('VALIDATION', 'Keep at least one template.');
    }
    if (set.name !== undefined || set.purpose !== undefined) assertUniqueTemplateName(ctx, purpose, set.name ?? cur.name, cur.id);
    const keys = Object.keys(set);
    const defaultChange = 'is_default' in patch && v.is_default !== undefined && v.is_default !== cur.is_default;
    if (keys.length === 0 && !defaultChange) return cur;
    const now = ctx.nowIso();
    if (keys.length > 0) {
      ctx.db.run(`UPDATE email_templates SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, [
        ...keys.map((k) => set[k]!),
        now,
        cur.id,
      ]);
    } else {
      ctx.db.run(`UPDATE email_templates SET updated_at = ? WHERE id = ?`, [now, cur.id]);
    }
    if (v.is_default === true) {
      normalizeDefaults(ctx, purpose, cur.id);
    } else if (v.is_default === false && cur.is_default) {
      // Unset: the next template of the purpose becomes the default (the only template stays default).
      ctx.db.run(`UPDATE email_templates SET is_default = 0 WHERE id = ?`, [cur.id]);
      const next = sortTemplates(
        ctx.db.all<TemplateRow>(`${TEMPLATE_COLS} WHERE purpose = ? AND id <> ?`, [purpose, cur.id]).map(toTemplate),
      )[0];
      normalizeDefaults(ctx, purpose, next?.id ?? cur.id);
    } else {
      // Moving purpose: the moved template keeps default only if its new purpose has none.
      if (set.purpose && set.purpose !== cur.purpose && cur.is_default) {
        ctx.db.run(`UPDATE email_templates SET is_default = 0 WHERE id = ?`, [cur.id]);
      }
      normalizeDefaults(ctx, purpose, null);
    }
    if (set.purpose && set.purpose !== cur.purpose) normalizeDefaults(ctx, cur.purpose, null);
    return templateById(ctx, cur.id)!;
  });
}

export function deleteEmailTemplate(ctx: Ctx, args: EngineArgs<'delete_email_template'>): null {
  return ctx.write(() => {
    const cur = templateById(ctx, args?.id);
    if (!cur) fail('NOT_FOUND', 'Template not found.');
    const n = ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM email_templates WHERE purpose = ?`, [cur.purpose])?.n ?? 0;
    if (n <= 1) fail('VALIDATION', 'Keep at least one template.');
    ctx.db.run(`DELETE FROM email_templates WHERE id = ?`, [cur.id]);
    normalizeDefaults(ctx, cur.purpose, null);
    return null;
  });
}

// ------------------------------------------------------------------ jawabdawa pending

interface ReminderStats {
  count: number;
  last_at: string | null;
  last_reference: string | null;
}

/** Jawabdawa Pending rows exactly as the 'jawabdawa_pending' queue (membership + days_pending). */
function pendingRows(ctx: Ctx, companyId?: string): CaseListRow[] {
  const rows = queueRows(ctx, 'jawabdawa_pending');
  return companyId ? rows.filter((r) => r.company_id === companyId) : rows;
}

/** email_prepared activity per case since its WS was sent (jawabdawa_tracking.sent_at). */
function reminderStats(ctx: Ctx, caseIds: string[]): Map<string, ReminderStats> {
  const out = new Map<string, ReminderStats>();
  if (caseIds.length === 0) return out;
  const rows: { case_id: string; occurred_at: string; metadata: string }[] = [];
  for (let i = 0; i < caseIds.length; i += 500) {
    const chunk = caseIds.slice(i, i + 500);
    rows.push(
      ...ctx.db.all<{ case_id: string; occurred_at: string; metadata: string }>(
        `SELECT a.case_id, a.occurred_at, a.metadata
           FROM case_activity a JOIN jawabdawa_tracking j ON j.case_id = a.case_id
          WHERE a.event_type = 'email_prepared' AND a.case_id IN (${chunk.map(() => '?').join(', ')})
            AND (j.sent_at IS NULL OR a.occurred_at >= j.sent_at)
          ORDER BY a.occurred_at, a.id`,
        chunk,
      ),
    );
  }
  for (const r of rows) {
    const s = out.get(r.case_id) ?? { count: 0, last_at: null, last_reference: null };
    s.count++;
    s.last_at = r.occurred_at;
    let ref: unknown = null;
    try {
      ref = (JSON.parse(r.metadata) as { reference?: unknown })?.reference ?? null;
    } catch {
      ref = null;
    }
    s.last_reference = typeof ref === 'string' ? ref : null;
    out.set(r.case_id, s);
  }
  return out;
}

function maxIso(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  return a > b ? a : b;
}

export function listJawabdawaPendingByCompany(ctx: Ctx): EngineResult<'list_jawabdawa_pending_by_company'> {
  const rows = pendingRows(ctx);
  const stats = reminderStats(ctx, rows.map((r) => r.id));
  const contactCounts = new Map(
    ctx.db
      .all<{ company_id: string; n: number }>(`SELECT company_id, count(*) AS n FROM email_contacts WHERE company_id IS NOT NULL GROUP BY company_id`)
      .map((r) => [r.company_id, r.n] as const),
  );
  const by = new Map<string, JawabdawaPendingCompany>();
  for (const r of rows) {
    const g =
      by.get(r.company_id) ??
      ({
        company_id: r.company_id,
        company_name: r.company_name,
        case_count: 0,
        oldest_days_pending: 0,
        contact_count: contactCounts.get(r.company_id) ?? 0,
        last_reminder_at: null,
      } satisfies JawabdawaPendingCompany);
    g.case_count++;
    g.oldest_days_pending = Math.max(g.oldest_days_pending, r.days_pending ?? 0);
    g.last_reminder_at = maxIso(g.last_reminder_at, stats.get(r.id)?.last_at ?? null);
    by.set(r.company_id, g);
  }
  return [...by.values()].sort(
    (a, b) => b.case_count - a.case_count || b.oldest_days_pending - a.oldest_days_pending || compareText(a.company_name, b.company_name),
  );
}

// ------------------------------------------------------------------ prepare

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** 'WS-' + 5 Crockford base32 chars (25 random bits taken from the engine's uuid source). */
export function newReference(ctx: Ctx): string {
  const hex = ctx.uuid().replace(/-/g, '');
  let n = parseInt(hex.slice(0, 8), 16) >>> 0; // 32 random bits (the version nibble is at hex index 12)
  let out = '';
  for (let i = 0; i < 5; i++) {
    out += CROCKFORD[n & 31];
    n >>>= 5;
  }
  return `WS-${out}`;
}

/** '+919876543210' → '+91 98765 43210'; other numbers unchanged. */
function displayPhone(p: string | null): string {
  if (!p) return '';
  const m = /^\+91(\d{5})(\d{5})$/.exec(p);
  return m ? `+91 ${m[1]} ${m[2]}` : p;
}

function daysAgo(n: number | null): string | null {
  if (n === null) return null;
  if (n <= 0) return 'today';
  return n === 1 ? '1 day ago' : `${n} days ago`;
}

/** One numbered line per case: case no. – title – claim no. – Case ID – WS sent on … (N days ago). Missing parts are skipped. */
export function casesTable(cases: EmailDraftCase[]): string {
  return cases
    .map((c, i) => {
      const parts: string[] = [];
      if (c.case_number) parts.push(c.case_number);
      parts.push(c.case_title || c.claimant_name);
      if (c.claim_number) parts.push(`Claim no. ${c.claim_number}`);
      parts.push(`Case ID ${c.case_code}`);
      if (c.sent_at) {
        const ago = daysAgo(c.days_pending);
        parts.push(`WS sent on ${formatIstDate(c.sent_at)}${ago ? ` (${ago})` : ''}`);
      }
      return `${i + 1}. ${parts.join(' – ')}`;
    })
    .join('\n');
}

/** Replaces known {placeholders} (single pass); unknown {words} are left as typed. */
export function renderTemplate(text: string, values: Record<string, string>): string {
  return text.replace(/\{([a-z_]+)\}/g, (m, k: string) => (Object.prototype.hasOwnProperty.call(values, k) ? values[k]! : m));
}

function pickTemplate(ctx: Ctx, templateId: unknown): EmailTemplate {
  if (templateId !== undefined && templateId !== null) {
    const t = templateById(ctx, templateId);
    if (!t) fail('NOT_FOUND', 'Template not found.');
    if (t.purpose !== 'jawabdawa_pending') fail('VALIDATION', 'This template is not for Jawabdawa Pending reminders.');
    return t;
  }
  const t = listEmailTemplates(ctx, { purpose: 'jawabdawa_pending' })[0];
  if (!t) fail('NOT_FOUND', 'Template not found.');
  return t;
}

const WS_CATEGORIES = new Set(['jawabdawa_draft', 'jawabdawa_signed']);

/** All non-deleted documents of the cases; WS documents (suggested) first within each case, then newest first. */
function attachmentsFor(ctx: Ctx, cases: EmailDraftCase[]): EmailDraftAttachment[] {
  const out: EmailDraftAttachment[] = [];
  for (const c of cases) {
    const docs = ctx.db.all<Omit<EmailDraftAttachment, 'case_code' | 'suggested'>>(
      `SELECT d.id AS document_id, d.case_id, d.file_name, d.mime_type, d.size_bytes, d.uploaded_at,
              cat.code AS category_code, cat.name AS category_name
         FROM case_documents d JOIN document_categories cat ON cat.id = d.category_id
        WHERE d.case_id = ? AND d.deleted_at IS NULL
        ORDER BY d.uploaded_at DESC, d.id DESC`,
      [c.id],
    );
    const rows = docs.map((d) => ({ ...d, case_code: c.case_code, suggested: WS_CATEGORIES.has(d.category_code) }));
    out.push(...rows.filter((d) => d.suggested), ...rows.filter((d) => !d.suggested));
  }
  return out;
}

function recipientsFor(ctx: Ctx, companyId: string): EmailDraft['recipients'] {
  const contacts = [
    ...listEmailContacts(ctx, { company_id: companyId }),
    ...listEmailContacts(ctx, { company_id: null }),
  ].filter((c) => c.default_field !== null);
  const seen = new Set<string>();
  const out: EmailDraft['recipients'] = { to: [], cc: [], bcc: [] };
  // A contact appears in one field only: To wins over CC, CC over BCC.
  for (const field of RECIPIENT_FIELDS) {
    for (const c of contacts) {
      if (c.default_field !== field) continue;
      const e = c.email.toLowerCase();
      if (seen.has(e)) continue;
      seen.add(e);
      out[field].push(e);
    }
  }
  return out;
}

export function prepareJawabdawaReminder(ctx: Ctx, args: EngineArgs<'prepare_jawabdawa_reminder'>): EngineResult<'prepare_jawabdawa_reminder'> {
  const companyId = parseUuid(args?.company_id);
  const company = companyId ? ctx.db.get<{ id: string; name: string }>(`SELECT id, name FROM companies WHERE id = ?`, [companyId]) : undefined;
  if (!company) fail('NOT_FOUND', 'Company not found.');
  const template = pickTemplate(ctx, args?.template_id);

  const pending = pendingRows(ctx, company.id);
  let rows: CaseListRow[];
  if (args?.case_ids !== undefined && args.case_ids !== null) {
    if (!Array.isArray(args.case_ids) || args.case_ids.length === 0) fail('VALIDATION', 'Select at least one case.');
    const byId = new Map(pending.map((r) => [r.id, r]));
    const wanted = new Set<string>();
    for (const raw of args.case_ids) {
      const id = parseUuid(raw);
      if (!id || !byId.has(id)) fail('VALIDATION', 'Some of the selected cases are not Jawabdawa Pending for this company.', `case_ids: ${String(raw)}`);
      wanted.add(id);
    }
    rows = pending.filter((r) => wanted.has(r.id));
  } else {
    rows = pending;
    if (rows.length === 0) fail('VALIDATION', 'This company has no Jawabdawa Pending cases.');
  }
  // Oldest WS first.
  rows = [...rows].sort((a, b) => (b.days_pending ?? 0) - (a.days_pending ?? 0) || compareText(a.case_code, b.case_code));

  const stats = reminderStats(ctx, rows.map((r) => r.id));
  const cases: EmailDraftCase[] = rows.map((r) => {
    const s = stats.get(r.id);
    return {
      id: r.id,
      case_code: r.case_code,
      case_number: r.case_number,
      case_title: r.case_title,
      claimant_name: r.claimant_name,
      claim_number: r.claim_number,
      sent_at: r.jawabdawa_sent_at,
      days_pending: r.days_pending,
      reminder_count: s?.count ?? 0,
      last_reminder_at: s?.last_at ?? null,
      last_reference: s?.last_reference ?? null,
    };
  });

  const reference = newReference(ctx);
  const profile = ctx.db.get<{ full_name: string | null; email: string | null; phone: string | null }>(
    `SELECT full_name, email, phone FROM profiles WHERE id = ?`,
    [LOCAL_OWNER_ID],
  );
  const values: Record<string, string> = {
    company_name: company.name,
    case_count: String(cases.length),
    cases_table: casesTable(cases),
    advocate_name: profile?.full_name ?? '',
    advocate_phone: displayPhone(profile?.phone ?? null),
    advocate_email: profile?.email ?? '',
    today: formatIstDate(ctx.now()),
    reference,
  };
  const subject = renderTemplate(template.subject, values).replace(/\s+/g, ' ').trim();
  const body = renderTemplate(template.body, values).replace(/[ \t]+$/gm, '').replace(/\s+$/, '');

  return {
    reference,
    company: { id: company.id, name: company.name },
    template: { id: template.id, name: template.name },
    subject,
    body,
    cases,
    attachments: attachmentsFor(ctx, cases),
    recipients: recipientsFor(ctx, company.id),
  };
}

// ------------------------------------------------------------------ log

const emailList = z.array(z.string(), { invalid_type_error: 'Recipients must be a list of email addresses.' }).max(100, 'Too many recipients.');
const logSchema = z.object({
  case_ids: z.array(z.string(), { required_error: 'Select at least one case.' }).min(1, 'Select at least one case.').max(500),
  reference: z.string({ required_error: 'Reference is required.' }).trim().min(1, 'Reference is required.').max(40, 'Reference is too long.'),
  subject: z.string().max(1000, 'Subject is too long.').default(''),
  template_name: z.string().max(200, 'Template name is too long.').default(''),
  to: emailList.default([]),
  cc: emailList.default([]),
  bcc: emailList.default([]),
  attachment_count: z.number().int('Invalid attachment count.').min(0, 'Invalid attachment count.').max(1000).default(0),
});

export function logEmailPrepared(ctx: Ctx, args: EngineArgs<'log_email_prepared'>): null {
  const v = parseOrThrow(logSchema, args ?? {});
  const to = [...new Set(v.to.map(normalizeEmail))];
  const cc = [...new Set(v.cc.map(normalizeEmail))];
  const bcc = [...new Set(v.bcc.map(normalizeEmail))];
  const ids: string[] = [];
  for (const raw of v.case_ids) {
    const id = parseUuid(raw);
    if (!id) fail('NOT_FOUND', 'Case not found.', `case_ids: ${raw}`);
    if (!ids.includes(id)) ids.push(id);
  }
  const parts = [to.length ? `to ${to.join(', ')}` : '', cc.length ? `cc ${cc.join(', ')}` : '', bcc.length ? `bcc ${bcc.join(', ')}` : ''].filter(Boolean);
  const description = `Reminder email prepared (Ref ${v.reference})${parts.length ? ` ${parts.join('; ')}` : ''}`;
  const metadata = {
    reference: v.reference,
    subject: v.subject,
    template_name: v.template_name,
    to,
    cc,
    bcc,
    attachment_count: v.attachment_count,
  };
  return ctx.write(() => {
    for (const id of ids) {
      const c = ctx.db.get<{ owner_id: string }>(`SELECT owner_id FROM cases WHERE id = ?`, [id]);
      if (!c) fail('NOT_FOUND', 'Case not found.', `case_ids: ${id}`);
      logActivity(ctx, c.owner_id, id, 'email_prepared', description, metadata);
    }
    return null;
  });
}
