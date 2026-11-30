import { describe, expect, it } from 'vitest';
import type { EmailContact } from '@cms/shared';
import {
  contactLabel,
  defaultRecipients,
  fieldOf,
  groupContacts,
  isValidEmail,
  normalizeRecipients,
  parseAddressList,
  recipientCount,
  removeRecipient,
  setRecipient,
  toggleRecipient,
  type Recipients,
} from '../email-recipients';

const T = '2026-11-01T00:00:00Z';
function contact(p: Partial<EmailContact> & { email: string }): EmailContact {
  return {
    id: p.email,
    company_id: null,
    name: null,
    designation: null,
    default_field: null,
    created_at: T,
    updated_at: T,
    ...p,
  };
}

const empty: Recipients = { to: [], cc: [], bcc: [] };

describe('recipient fields', () => {
  it('keeps an address in one field only', () => {
    let r = setRecipient(empty, ' Claims@Insurer.in ', 'to');
    expect(r).toEqual({ to: ['claims@insurer.in'], cc: [], bcc: [] });
    r = setRecipient(r, 'claims@insurer.in', 'cc');
    expect(r).toEqual({ to: [], cc: ['claims@insurer.in'], bcc: [] });
    expect(fieldOf(r, 'CLAIMS@insurer.in')).toBe('cc');
    expect(setRecipient(r, 'claims@insurer.in', 'cc')).toBe(r);
  });

  it('toggles like a checkmark', () => {
    let r = toggleRecipient(empty, 'a@x.in', 'bcc');
    expect(r.bcc).toEqual(['a@x.in']);
    r = toggleRecipient(r, 'a@x.in', 'to');
    expect(r).toEqual({ to: ['a@x.in'], cc: [], bcc: [] });
    r = toggleRecipient(r, 'a@x.in', 'to');
    expect(recipientCount(r)).toBe(0);
  });

  it('removes from any field', () => {
    expect(removeRecipient({ to: ['a@x.in'], cc: ['b@x.in'], bcc: [] }, 'B@x.in')).toEqual({ to: ['a@x.in'], cc: [], bcc: [] });
  });

  it('normalises recipients from the phone (dedupe, first field wins)', () => {
    expect(
      normalizeRecipients({
        to: ['A@x.in', 'a@x.in'],
        cc: ['a@x.in', 'c@x.in'],
        bcc: ['C@x.in', 'd@x.in'],
      }),
    ).toEqual({
      to: ['a@x.in'],
      cc: ['c@x.in'],
      bcc: ['d@x.in'],
    });
    expect(normalizeRecipients(undefined)).toEqual(empty);
  });
});

describe('grouping contacts', () => {
  const company = [
    contact({
      email: 'claims@insurer.in',
      name: 'Claims desk',
      company_id: 'co1',
      default_field: 'to',
    }),
    contact({
      email: 'legal@insurer.in',
      company_id: 'co1',
      default_field: 'cc',
    }),
    contact({ email: 'shared@me.in', company_id: 'co1' }),
  ];
  const mine = [
    contact({ email: 'office@me.in', name: 'My office', default_field: 'bcc' }),
    contact({ email: 'shared@me.in', default_field: 'to' }),
    contact({ email: 'quiet@me.in' }),
  ];

  it('builds default To / CC / BCC from "Put in by default"; company contacts win', () => {
    expect(defaultRecipients([...mine, ...company])).toEqual({
      to: ['claims@insurer.in', 'shared@me.in'],
      cc: ['legal@insurer.in'],
      bcc: ['office@me.in'],
    });
  });

  it('lists company contacts, then My contacts, each address once', () => {
    const groups = groupContacts('Bajaj Allianz', company, mine);
    expect(groups.map((g) => [g.key, g.label, g.contacts.map((c) => c.email)])).toEqual([
      ['company', 'Bajaj Allianz', ['claims@insurer.in', 'legal@insurer.in', 'shared@me.in']],
      ['mine', 'My contacts', ['office@me.in', 'quiet@me.in']],
    ]);
    expect(groupContacts('X', [], [])).toEqual([]);
  });

  it('labels a chip with the saved name', () => {
    expect(contactLabel('CLAIMS@insurer.in', company)).toEqual({
      name: 'Claims desk',
      email: 'claims@insurer.in',
    });
    expect(contactLabel('new@x.in', company)).toEqual({
      name: null,
      email: 'new@x.in',
    });
  });
});

describe('typed addresses', () => {
  it('validates', () => {
    expect(isValidEmail('a.b@insurer.co.in')).toBe(true);
    expect(isValidEmail('a b@x.in')).toBe(false);
    expect(isValidEmail('no-at.in')).toBe(false);
    expect(isValidEmail('x@y')).toBe(false);
  });

  it('parses a pasted list', () => {
    expect(parseAddressList('A@x.in, <b@y.in>; a@x.in nonsense')).toEqual({
      valid: ['a@x.in', 'b@y.in'],
      invalid: ['nonsense'],
    });
  });
});
