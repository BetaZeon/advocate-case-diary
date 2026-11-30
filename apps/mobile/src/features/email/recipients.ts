/**
 * Pure helpers for the "Signed WS reminders" email screens (no React, no native modules — unit tested).
 * A recipient address lives in exactly one of To / CC / BCC.
 */
import type { EmailContact, EmailDraftCase, JawabdawaPendingCompany, RecipientField } from '@cms/shared';

export interface Recipients {
  to: string[];
  cc: string[];
  bcc: string[];
}

export const RECIPIENT_FIELDS: readonly RecipientField[] = ['to', 'cc', 'bcc'];

export const FIELD_LABELS: Record<RecipientField, string> = { to: 'To', cc: 'CC', bcc: 'BCC' };

export const FIELD_HELP: Record<RecipientField, string> = {
  to: 'The people who should reply.',
  cc: 'Copied: they see the email and who else got it.',
  bcc: 'Hidden copy: others do not see these addresses.',
};

export const EMPTY_RECIPIENTS: Recipients = { to: [], cc: [], bcc: [] };

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Plain check for a usable address: one @, a dot in the domain part, no spaces. */
export function isValidEmail(email: string): boolean {
  return /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>".]{2,}$/.test(email.trim());
}

/** Error sentence for the "Email" field, or null when fine. */
export function emailError(email: string): string | null {
  if (!email.trim()) return 'Type the email address.';
  if (!isValidEmail(email)) return 'Enter a full email address, like name@example.com.';
  return null;
}

/** Which field an address is in (case-insensitive), or null. */
export function fieldOf(r: Recipients, email: string): RecipientField | null {
  const e = normalizeEmail(email);
  for (const f of RECIPIENT_FIELDS) if (r[f].some((x) => normalizeEmail(x) === e)) return f;
  return null;
}

/** Removes an address from every field. */
export function removeRecipient(r: Recipients, email: string): Recipients {
  const e = normalizeEmail(email);
  const drop = (list: string[]) => list.filter((x) => normalizeEmail(x) !== e);
  return { to: drop(r.to), cc: drop(r.cc), bcc: drop(r.bcc) };
}

/** Puts an address in `field`, taking it out of any other field first (an address is in one field only). */
export function addRecipient(r: Recipients, email: string, field: RecipientField): Recipients {
  const e = normalizeEmail(email);
  if (!e) return r;
  const out = removeRecipient(r, e);
  out[field] = [...out[field], e];
  return out;
}

/** Tap in the "Add to …" list: in this field → remove; elsewhere or nowhere → put it in this field. */
export function toggleRecipient(r: Recipients, email: string, field: RecipientField): Recipients {
  return fieldOf(r, email) === field ? removeRecipient(r, email) : addRecipient(r, email, field);
}

/** Cleans a recipients object from the engine: lower-case, de-duplicated, each address in its first field only. */
export function normalizeRecipients(r: Partial<Recipients> | null | undefined): Recipients {
  let out: Recipients = { to: [], cc: [], bcc: [] };
  for (const f of RECIPIENT_FIELDS) {
    for (const e of r?.[f] ?? []) if (normalizeEmail(e) && !fieldOf(out, e)) out = addRecipient(out, e, f);
  }
  return out;
}

export function recipientCount(r: Recipients): number {
  return r.to.length + r.cc.length + r.bcc.length;
}

/** "Open in Gmail" needs at least one To address. */
export function canOpenEmail(r: Recipients): boolean {
  return r.to.length > 0;
}

/** Contact's display name (name, else the address). */
export function contactName(c: Pick<EmailContact, 'name' | 'email'>): string {
  return c.name?.trim() || c.email;
}

export function defaultFieldLabel(f: RecipientField | null | undefined): string {
  return f ? `Usually in: ${FIELD_LABELS[f]}` : 'Not pre-selected';
}

// ---------------------------------------------------------------- dates and summary lines

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "25 Nov" this year, "25 Nov 2025" otherwise (local time). */
export function shortDate(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const base = `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return d.getFullYear() === now.getFullYear() ? base : `${base} ${d.getFullYear()}`;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "5 cases waiting · oldest 49 days" */
export function pendingSummary(c: Pick<JawabdawaPendingCompany, 'case_count' | 'oldest_days_pending'>): string {
  return `${plural(c.case_count, 'case', 'cases')} waiting · oldest ${plural(c.oldest_days_pending, 'day', 'days')}`;
}

/** "Last reminder 25 Nov" / "No reminder sent yet" */
export function lastReminderLine(at: string | null | undefined, now?: Date): string {
  return at ? `Last reminder ${shortDate(at, now)}` : 'No reminder sent yet';
}

/** "Reminder sent 2 times, last 25 Nov (Ref WS-7K3QD)" / "No reminder sent yet" */
export function reminderHistoryLine(c: Pick<EmailDraftCase, 'reminder_count' | 'last_reminder_at' | 'last_reference'>, now?: Date): string {
  if (!c.reminder_count) return 'No reminder sent yet';
  const times = c.reminder_count === 1 ? 'once' : `${c.reminder_count} times`;
  const last = c.last_reminder_at ? `, last ${shortDate(c.last_reminder_at, now)}` : '';
  const ref = c.last_reference ? ` (Ref ${c.last_reference})` : '';
  return `Reminder sent ${times}${last}${ref}`;
}

/** "Waiting 49 days · sent 13 Oct" */
export function caseWaitingLine(c: Pick<EmailDraftCase, 'days_pending' | 'sent_at'>, now?: Date): string {
  const parts: string[] = [];
  if (c.days_pending != null) parts.push(`Waiting ${plural(c.days_pending, 'day', 'days')}`);
  if (c.sent_at) parts.push(`WS sent ${shortDate(c.sent_at, now)}`);
  return parts.join(' · ');
}

// ---------------------------------------------------------------- text editing

export interface Selection {
  start: number;
  end: number;
}

/** Inserts `insert` at the selection (replacing selected text); appends when there is no selection. */
export function insertAtSelection(text: string, insert: string, sel: Selection | null | undefined): { text: string; cursor: number } {
  if (!sel || sel.start < 0 || sel.start > text.length) {
    const sep = text && !/\s$/.test(text) ? ' ' : '';
    const out = `${text}${sep}${insert}`;
    return { text: out, cursor: out.length };
  }
  const start = Math.min(sel.start, sel.end);
  const end = Math.min(Math.max(sel.start, sel.end), text.length);
  const out = text.slice(0, start) + insert + text.slice(end);
  return { text: out, cursor: start + insert.length };
}

/** Whether the selected cases changed (order-insensitive). */
export function sameIds(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const s = new Set(a);
  return b.every((x) => s.has(x));
}

/** Ticks/unticks a case, keeping at least one ticked. Returns null when the last one would be unticked. */
export function toggleCase(selected: readonly string[], id: string): string[] | null {
  if (selected.includes(id)) {
    if (selected.length <= 1) return null;
    return selected.filter((x) => x !== id);
  }
  return [...selected, id];
}
