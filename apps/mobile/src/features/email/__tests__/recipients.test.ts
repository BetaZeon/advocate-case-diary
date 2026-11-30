import {
  addRecipient,
  canOpenEmail,
  caseWaitingLine,
  contactName,
  defaultFieldLabel,
  emailError,
  EMPTY_RECIPIENTS,
  fieldOf,
  insertAtSelection,
  isValidEmail,
  lastReminderLine,
  normalizeRecipients,
  pendingSummary,
  recipientCount,
  reminderHistoryLine,
  removeRecipient,
  sameIds,
  shortDate,
  toggleCase,
  toggleRecipient,
} from '../recipients';

const NOW = new Date(2026, 11, 1, 10, 0, 0); // 01 Dec 2026, local

describe('email validation', () => {
  it('accepts normal addresses and rejects broken ones', () => {
    expect(isValidEmail('claims@icici.com')).toBe(true);
    expect(isValidEmail('  R.K.Verma@Bajaj-Allianz.co.in ')).toBe(true);
    for (const bad of ['', 'abc', 'a@b', 'a b@c.com', 'a@b.c', 'a@@b.com', 'a@b.com, c@d.com']) expect(isValidEmail(bad)).toBe(false);
  });

  it('emailError says how to fix it', () => {
    expect(emailError('')).toBe('Type the email address.');
    expect(emailError('abc')).toMatch(/full email address/);
    expect(emailError('a@b.com')).toBeNull();
  });
});

describe('recipients: one field per address', () => {
  it('adds lower-cased and moves between fields', () => {
    let r = addRecipient(EMPTY_RECIPIENTS, ' A@X.com ', 'to');
    expect(r).toEqual({ to: ['a@x.com'], cc: [], bcc: [] });
    r = addRecipient(r, 'a@x.com', 'cc');
    expect(r).toEqual({ to: [], cc: ['a@x.com'], bcc: [] });
    expect(fieldOf(r, 'A@X.COM')).toBe('cc');
    expect(fieldOf(r, 'b@x.com')).toBeNull();
  });

  it('does not duplicate when added twice to the same field', () => {
    const r = addRecipient(addRecipient(EMPTY_RECIPIENTS, 'a@x.com', 'to'), 'A@x.com', 'to');
    expect(r.to).toEqual(['a@x.com']);
    expect(recipientCount(r)).toBe(1);
  });

  it('toggle removes from this field, moves from another field', () => {
    let r = toggleRecipient(EMPTY_RECIPIENTS, 'a@x.com', 'bcc');
    expect(r.bcc).toEqual(['a@x.com']);
    r = toggleRecipient(r, 'a@x.com', 'to');
    expect(r).toEqual({ to: ['a@x.com'], cc: [], bcc: [] });
    r = toggleRecipient(r, 'a@x.com', 'to');
    expect(r).toEqual(EMPTY_RECIPIENTS);
  });

  it('remove takes it out of every field; empty input is ignored', () => {
    const r = { to: ['a@x.com'], cc: ['b@x.com'], bcc: [] };
    expect(removeRecipient(r, 'B@X.com')).toEqual({ to: ['a@x.com'], cc: [], bcc: [] });
    expect(addRecipient(r, '  ', 'to')).toBe(r);
  });

  it('normalizeRecipients keeps the first field for duplicates', () => {
    expect(normalizeRecipients({ to: ['A@x.com', 'a@x.com'], cc: ['a@x.com', 'c@x.com'], bcc: ['C@X.com', 'd@x.com'] })).toEqual({
      to: ['a@x.com'],
      cc: ['c@x.com'],
      bcc: ['d@x.com'],
    });
    expect(normalizeRecipients(undefined)).toEqual(EMPTY_RECIPIENTS);
  });

  it('Open in Gmail needs a To address', () => {
    expect(canOpenEmail({ to: [], cc: ['a@x.com'], bcc: [] })).toBe(false);
    expect(canOpenEmail({ to: ['a@x.com'], cc: [], bcc: [] })).toBe(true);
  });

  it('contact labels', () => {
    expect(contactName({ name: '  ', email: 'a@x.com' })).toBe('a@x.com');
    expect(contactName({ name: 'Mr. Verma', email: 'a@x.com' })).toBe('Mr. Verma');
    expect(defaultFieldLabel('cc')).toBe('Usually in: CC');
    expect(defaultFieldLabel(null)).toBe('Not pre-selected');
  });
});

describe('summary lines', () => {
  it('shortDate drops the year only for this year', () => {
    expect(shortDate(new Date(2026, 10, 25).toISOString(), NOW)).toBe('25 Nov');
    expect(shortDate(new Date(2025, 0, 3).toISOString(), NOW)).toBe('3 Jan 2025');
    expect(shortDate(null, NOW)).toBe('');
    expect(shortDate('nope', NOW)).toBe('');
  });

  it('company lines', () => {
    expect(pendingSummary({ case_count: 5, oldest_days_pending: 49 })).toBe('5 cases waiting · oldest 49 days');
    expect(pendingSummary({ case_count: 1, oldest_days_pending: 1 })).toBe('1 case waiting · oldest 1 day');
    expect(lastReminderLine(null)).toBe('No reminder sent yet');
    expect(lastReminderLine(new Date(2026, 10, 25).toISOString(), NOW)).toBe('Last reminder 25 Nov');
  });

  it('case reminder history', () => {
    const at = new Date(2026, 10, 25).toISOString();
    expect(reminderHistoryLine({ reminder_count: 0, last_reminder_at: null, last_reference: null })).toBe('No reminder sent yet');
    expect(reminderHistoryLine({ reminder_count: 1, last_reminder_at: at, last_reference: 'WS-7K3QD' }, NOW)).toBe('Reminder sent once, last 25 Nov (Ref WS-7K3QD)');
    expect(reminderHistoryLine({ reminder_count: 2, last_reminder_at: at, last_reference: null }, NOW)).toBe('Reminder sent 2 times, last 25 Nov');
    expect(caseWaitingLine({ days_pending: 49, sent_at: new Date(2026, 9, 13).toISOString() }, NOW)).toBe('Waiting 49 days · WS sent 13 Oct');
    expect(caseWaitingLine({ days_pending: null, sent_at: null })).toBe('');
  });
});

describe('editing helpers', () => {
  it('insertAtSelection inserts at the cursor or replaces the selection', () => {
    expect(insertAtSelection('Dear Sir', '{company_name}', { start: 5, end: 5 })).toEqual({ text: 'Dear {company_name}Sir', cursor: 19 });
    expect(insertAtSelection('Dear Sir', 'Madam', { start: 5, end: 8 })).toEqual({ text: 'Dear Madam', cursor: 10 });
    expect(insertAtSelection('Dear Sir', 'X', { start: 8, end: 5 }).text).toBe('Dear X');
  });

  it('insertAtSelection appends with a space when there is no cursor', () => {
    expect(insertAtSelection('Ref', '{reference}', null)).toEqual({ text: 'Ref {reference}', cursor: 15 });
    expect(insertAtSelection('', '{reference}', undefined).text).toBe('{reference}');
    expect(insertAtSelection('Ref ', '{reference}', { start: 99, end: 99 }).text).toBe('Ref {reference}');
  });

  it('toggleCase keeps at least one case', () => {
    expect(toggleCase(['a', 'b'], 'a')).toEqual(['b']);
    expect(toggleCase(['b'], 'b')).toBeNull();
    expect(toggleCase(['b'], 'a')).toEqual(['b', 'a']);
    expect(sameIds(['a', 'b'], ['b', 'a'])).toBe(true);
    expect(sameIds(['a'], ['a', 'b'])).toBe(false);
  });
});
