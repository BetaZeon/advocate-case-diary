import type { EmailContact, RecipientField } from '@cms/shared';

/** To / CC / BCC of the email being written. Every address sits in one field only. */
export interface Recipients {
  to: string[];
  cc: string[];
  bcc: string[];
}

export const RECIPIENT_FIELDS: readonly RecipientField[] = ['to', 'cc', 'bcc'];
export const FIELD_LABELS: Record<RecipientField, string> = {
  to: 'To',
  cc: 'CC',
  bcc: 'BCC',
};

export const EMPTY_RECIPIENTS: Recipients = { to: [], cc: [], bcc: [] };

export function normalizeEmail(s: string): string {
  return s.trim().toLowerCase();
}

/** Simple, permissive check (one @, a dot in the domain, no spaces). The phone validates again when saving. */
export function isValidEmail(s: string): boolean {
  return /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]{2,}$/.test(s.trim());
}

/** Splits pasted text ("a@x.in, b@y.in; c@z.in") into normalised addresses; invalid parts are returned separately. */
export function parseAddressList(text: string): {
  valid: string[];
  invalid: string[];
} {
  const valid: string[] = [];
  const invalid: string[] = [];
  for (const raw of text.split(/[\s,;]+/)) {
    const part = raw.replace(/^<|>$/g, '');
    if (!part) continue;
    if (isValidEmail(part)) {
      const e = normalizeEmail(part);
      if (!valid.includes(e)) valid.push(e);
    } else invalid.push(part);
  }
  return { valid, invalid };
}

/** Which field an address is in, or null. */
export function fieldOf(r: Recipients, email: string): RecipientField | null {
  const e = normalizeEmail(email);
  return RECIPIENT_FIELDS.find((f) => r[f].includes(e)) ?? null;
}

export function removeRecipient(r: Recipients, email: string): Recipients {
  const e = normalizeEmail(email);
  return {
    to: r.to.filter((x) => x !== e),
    cc: r.cc.filter((x) => x !== e),
    bcc: r.bcc.filter((x) => x !== e),
  };
}

/** Puts the address in `field` (moving it out of any other field). Already there → unchanged. */
export function setRecipient(r: Recipients, email: string, field: RecipientField): Recipients {
  const e = normalizeEmail(email);
  if (!e) return r;
  if (r[field].includes(e)) return r;
  const next = removeRecipient(r, e);
  return { ...next, [field]: [...next[field], e] };
}

/** Checkmark behaviour of the "Add" lists: ticked in this field → removed; otherwise put in this field. */
export function toggleRecipient(r: Recipients, email: string, field: RecipientField): Recipients {
  return fieldOf(r, email) === field ? removeRecipient(r, email) : setRecipient(r, email, field);
}

/** Cleans a recipients object from the phone: normalised, de-duplicated, an address kept in its first field only. */
export function normalizeRecipients(r: Partial<Recipients> | null | undefined): Recipients {
  let out: Recipients = { to: [], cc: [], bcc: [] };
  for (const f of RECIPIENT_FIELDS) {
    for (const e of r?.[f] ?? []) {
      if (!e || fieldOf(out, e)) continue;
      out = setRecipient(out, e, f);
    }
  }
  return out;
}

/** Pre-selected recipients from the contacts' "Put in by default" (company contacts first, then the rest). */
export function defaultRecipients(contacts: readonly EmailContact[]): Recipients {
  let out: Recipients = { to: [], cc: [], bcc: [] };
  const ordered = [...contacts].sort((a, b) => Number(a.company_id === null) - Number(b.company_id === null));
  for (const c of ordered) {
    if (!c.default_field || fieldOf(out, c.email)) continue;
    out = setRecipient(out, c.email, c.default_field);
  }
  return out;
}

export interface ContactGroup {
  key: 'company' | 'mine';
  label: string;
  contacts: EmailContact[];
}

/**
 * Groups contacts for the "Add" lists: the company's own contacts, then "My contacts" (global). An address saved in
 * both places is listed once, under the company. Empty groups are dropped.
 */
export function groupContacts(companyName: string, companyContacts: readonly EmailContact[], myContacts: readonly EmailContact[]): ContactGroup[] {
  const seen = new Set<string>();
  const pick = (list: readonly EmailContact[]) =>
    list.filter((c) => {
      const e = normalizeEmail(c.email);
      if (seen.has(e)) return false;
      seen.add(e);
      return true;
    });
  const groups: ContactGroup[] = [
    { key: 'company', label: companyName, contacts: pick(companyContacts) },
    { key: 'mine', label: 'My contacts', contacts: pick(myContacts) },
  ];
  return groups.filter((g) => g.contacts.length > 0);
}

/** "Name <email>" style label for a chip; just the address when no saved contact has a name. */
export function contactLabel(email: string, contacts: readonly EmailContact[]): { name: string | null; email: string } {
  const e = normalizeEmail(email);
  const c = contacts.find((x) => normalizeEmail(x.email) === e && x.name);
  return { name: c?.name ?? null, email: e };
}

export function recipientCount(r: Recipients): number {
  return r.to.length + r.cc.length + r.bcc.length;
}
