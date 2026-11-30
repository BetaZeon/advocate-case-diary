import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { createEngine } from '@cms/engine';
import { createNodeFileStore, openNodeDatabase } from '@cms/engine/node';
import {
  buildGmailComposeUrl,
  buildMailtoUrl,
  createEmailContact,
  createEmailTemplate,
  deleteEmailContact,
  deleteEmailTemplate,
  gmailSearchUrl,
  listEmailContacts,
  listEmailTemplates,
  listJawabdawaPendingByCompany,
  logEmailPrepared,
  prepareJawabdawaReminder,
  updateEmailContact,
  updateEmailTemplate,
} from '../email';
import { createLocalClient } from '../local';
import { CmsError } from '../errors';
import { invalidateCaseRelated, invalidateEmailLogged, invalidateEmailRelated } from '../hooks';
import { queryKeys } from '../queryKeys';
import { createMockClient, engineError } from './mockClient';

const CO = '22222222-2222-4222-8222-222222222222';

describe('URL helpers', () => {
  const p = {
    to: ['a@x.com', ' b+tag@y.com '],
    cc: ['c@z.in'],
    bcc: [],
    subject: 'Reminder – WS & co [Ref WS-7K3QD]',
    body: 'Dear Sir,\n\n1. MACP 1/2026 – A vs B\nRegards',
  };

  it('buildMailtoUrl follows RFC 6068', () => {
    const u = buildMailtoUrl(p);
    expect(u).toBe(
      'mailto:a@x.com,b%2Btag@y.com?cc=c@z.in' +
        `&subject=${encodeURIComponent(p.subject)}` +
        '&body=Dear%20Sir%2C%0D%0A%0D%0A1.%20MACP%201%2F2026%20%E2%80%93%20A%20vs%20B%0D%0ARegards',
    );
    expect(u).not.toContain('bcc=');
    expect(buildMailtoUrl({ cc: ['x@y.com'] })).toBe('mailto:?cc=x@y.com');
    expect(buildMailtoUrl({ body: 'a\r\nb\rc' })).toBe('mailto:?body=a%0D%0Ab%0D%0Ac');
    expect(buildMailtoUrl({})).toBe('mailto:');
  });

  it('buildGmailComposeUrl', () => {
    const u = buildGmailComposeUrl(p);
    expect(u.startsWith('https://mail.google.com/mail/?view=cm&fs=1&to=')).toBe(true);
    const q = new URL(u).searchParams;
    expect(q.get('to')).toBe('a@x.com,b+tag@y.com');
    expect(q.get('cc')).toBe('c@z.in');
    expect(q.has('bcc')).toBe(false);
    expect(q.get('su')).toBe(p.subject);
    expect(q.get('body')).toBe(p.body);
    expect(u).toContain(`&su=${encodeURIComponent(p.subject)}`);
  });

  it('gmailSearchUrl', () => {
    expect(gmailSearchUrl('WS-7K3QD')).toBe('https://mail.google.com/mail/u/0/#search/WS-7K3QD');
    expect(gmailSearchUrl('"Ref WS-7K3QD" in:anywhere')).toBe(`https://mail.google.com/mail/u/0/#search/${encodeURIComponent('"Ref WS-7K3QD" in:anywhere')}`);
  });
});

describe('email functions → engine methods', () => {
  it('map arguments', async () => {
    const { client, calls } = createMockClient();
    await listEmailContacts(client);
    await listEmailContacts(client, { companyId: null });
    await listEmailContacts(client, { companyId: CO, includeGlobal: true });
    await createEmailContact(client, { company_id: CO, email: 'a@b.com', default_field: 'to' });
    await updateEmailContact(client, 'k1', { default_field: null });
    await deleteEmailContact(client, 'k1');
    await listEmailTemplates(client);
    await listEmailTemplates(client, 'jawabdawa_pending');
    await createEmailTemplate(client, { name: 'N', purpose: 'jawabdawa_pending', subject: 'S', body: 'B' });
    await updateEmailTemplate(client, 't1', { is_default: true });
    await deleteEmailTemplate(client, 't1');
    await listJawabdawaPendingByCompany(client);
    await prepareJawabdawaReminder(client, { companyId: CO });
    await prepareJawabdawaReminder(client, { companyId: CO, templateId: 't1', caseIds: ['c1'] });
    await logEmailPrepared(client, { caseIds: ['c1'], reference: 'WS-1', subject: 'S', templateName: 'N', to: ['a@b.com'], cc: [], bcc: [], attachmentCount: 1 });
    expect(calls.call).toEqual([
      { method: 'list_email_contacts', args: {} },
      { method: 'list_email_contacts', args: { company_id: null } },
      { method: 'list_email_contacts', args: { company_id: CO, include_global: true } },
      { method: 'create_email_contact', args: { input: { company_id: CO, email: 'a@b.com', default_field: 'to' } } },
      { method: 'update_email_contact', args: { id: 'k1', patch: { default_field: null } } },
      { method: 'delete_email_contact', args: { id: 'k1' } },
      { method: 'list_email_templates', args: {} },
      { method: 'list_email_templates', args: { purpose: 'jawabdawa_pending' } },
      { method: 'create_email_template', args: { input: { name: 'N', purpose: 'jawabdawa_pending', subject: 'S', body: 'B' } } },
      { method: 'update_email_template', args: { id: 't1', patch: { is_default: true } } },
      { method: 'delete_email_template', args: { id: 't1' } },
      { method: 'list_jawabdawa_pending_by_company', args: {} },
      { method: 'prepare_jawabdawa_reminder', args: { company_id: CO } },
      { method: 'prepare_jawabdawa_reminder', args: { company_id: CO, template_id: 't1', case_ids: ['c1'] } },
      {
        method: 'log_email_prepared',
        args: { case_ids: ['c1'], reference: 'WS-1', subject: 'S', template_name: 'N', to: ['a@b.com'], cc: [], bcc: [], attachment_count: 1 },
      },
    ]);
  });

  it('passes engine errors through as CmsError', async () => {
    const { client } = createMockClient({
      call: () => {
        throw engineError('DUPLICATE', 'This email is already saved for this company.');
      },
    });
    const e = (await createEmailContact(client, { email: 'a@b.com' }).catch((x: unknown) => x)) as CmsError;
    expect(e).toBeInstanceOf(CmsError);
    expect(e.code).toBe('DUPLICATE');
    expect(e.message).toBe('This email is already saved for this company.');
  });
});

describe('invalidation used by the email hooks', () => {
  function seeded() {
    const qc = new QueryClient();
    const keys = {
      contacts: queryKeys.email.contacts.list({ companyId: CO }),
      templates: queryKeys.email.templates.list('jawabdawa_pending'),
      pending: queryKeys.email.jawabdawaPending(),
      activity: queryKeys.cases.activity('c1'),
      otherActivity: queryKeys.cases.activity('c2'),
      dashboard: queryKeys.dashboard(),
      settings: queryKeys.settings(),
    };
    for (const k of Object.values(keys)) qc.setQueryData(k, 1);
    const stale = (k: readonly unknown[]) => qc.getQueryState(k)?.isInvalidated ?? false;
    return { qc, keys, stale };
  }

  it('contacts / templates mutations', async () => {
    const a = seeded();
    await invalidateEmailRelated(a.qc, 'contacts');
    expect([a.stale(a.keys.contacts), a.stale(a.keys.pending), a.stale(a.keys.templates), a.stale(a.keys.settings)]).toEqual([true, true, false, false]);
    const b = seeded();
    await invalidateEmailRelated(b.qc, 'templates');
    expect([b.stale(b.keys.templates), b.stale(b.keys.contacts)]).toEqual([true, false]);
  });

  it('log_email_prepared → pending list, case activity, dashboard', async () => {
    const { qc, keys, stale } = seeded();
    await invalidateEmailLogged(qc, ['c1']);
    expect([stale(keys.pending), stale(keys.activity), stale(keys.dashboard), stale(keys.otherActivity), stale(keys.contacts)]).toEqual([
      true,
      true,
      true,
      false,
      false,
    ]);
  });

  it('case changes refresh the pending list', async () => {
    const { qc, keys, stale } = seeded();
    await invalidateCaseRelated(qc);
    expect(stale(keys.pending)).toBe(true);
  });

  it('email keys live under cms', () => {
    for (const k of [queryKeys.email.contacts.list(), queryKeys.email.templates.list(), queryKeys.email.jawabdawaPending()]) {
      expect(k.slice(0, 2)).toEqual(['cms', 'email']);
    }
  });
});

describe('local transport against the real engine', () => {
  it('contacts, templates, prepare and log work end-to-end', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cms-api-email-'));
    const db = openNodeDatabase(join(dir, 'db.sqlite'));
    const engine = createEngine({ db, files: createNodeFileStore(join(dir, 'files')), closeDb: () => db.close() });
    try {
      const client = createLocalClient(engine);
      const co = await engine.create_company({ input: { name: 'Alpha Insurance' } });
      const r = await engine.create_case({
        p_case: { company_id: co.id, appointment_date: '2026-11-01', case_title: 'Asha vs Bharat', claimant_name: 'Asha' },
        p_needs_registration: false,
        p_allow_duplicate: false,
      });
      if (r.status !== 'created') throw new Error('not created');
      await engine.mark_jawabdawa_sent({ p_case_id: r.case_id });
      await createEmailContact(client, { company_id: co.id, email: 'Legal@Alpha.com', default_field: 'to' });
      expect((await listEmailContacts(client, { companyId: co.id }))[0]!.email).toBe('legal@alpha.com');
      expect((await listEmailTemplates(client, 'jawabdawa_pending'))[0]!.is_default).toBe(true);
      expect(await listJawabdawaPendingByCompany(client)).toMatchObject([{ company_id: co.id, case_count: 1, contact_count: 1 }]);
      const d = await prepareJawabdawaReminder(client, { companyId: co.id });
      expect(d.recipients.to).toEqual(['legal@alpha.com']);
      await logEmailPrepared(client, {
        caseIds: d.cases.map((c) => c.id),
        reference: d.reference,
        subject: d.subject,
        templateName: d.template.name,
        ...d.recipients,
        attachmentCount: d.attachments.length,
      });
      expect((await listJawabdawaPendingByCompany(client))[0]!.last_reminder_at).not.toBeNull();
      const err = (await createEmailContact(client, { company_id: co.id, email: 'legal@alpha.com' }).catch((x: unknown) => x)) as CmsError;
      expect(err.code).toBe('DUPLICATE');
    } finally {
      engine.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
