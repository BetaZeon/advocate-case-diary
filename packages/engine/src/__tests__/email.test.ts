import { ACTIVITY_EVENT, LOCAL_OWNER_ID, SYSTEM_DOCUMENT_CATEGORIES } from '@cms/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { DEFAULT_EMAIL_TEMPLATE_ID, migrate, SCHEMA_V1, SCHEMA_VERSION, systemCategoryId } from '../db/schema';
import { createEngine } from '../core/engine';
import { casesTable, renderTemplate } from '../core/email';
import { createNodeFileStore, openNodeDatabase } from '../drivers/node';
import { seedDemo } from '../seed/demo';
import { type TestEnv, DAY, addCompany, err, makeEnv, newCase } from './helpers';

let env: TestEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

const catId = (code: string) => systemCategoryId(SYSTEM_DOCUMENT_CATEGORIES.findIndex((c) => c.code === code));

/** A case in the Jawabdawa Pending queue, WS sent `sentDaysAgo` days before the env clock. */
async function pendingCase(e: TestEnv, companyId: string, sentDaysAgo: number, p: Record<string, unknown> = {}) {
  const c = await newCase(e.engine, companyId, { appointment_date: '2026-09-01', ...p });
  await e.engine.mark_jawabdawa_sent({ p_case_id: c.id, p_at: new Date(e.clock.now.getTime() - sentDaysAgo * DAY).toISOString() });
  return c;
}

describe('migration v3', () => {
  it('upgrades a v2 database: keeps case_activity rows, adds email_prepared, migrates companies.email, seeds the template', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cms-mig-'));
    try {
      const path = join(dir, 'db.sqlite');
      // Build a v2 database: the v1 DDL with the old case_activity CHECK (no 'email_prepared').
      const db = openNodeDatabase(path);
      db.exec('PRAGMA foreign_keys = ON');
      const oldList = ACTIVITY_EVENT.filter((x) => x !== 'email_prepared').map((x) => `'${x}'`).join(', ');
      const v2 = SCHEMA_V1.replace(ACTIVITY_EVENT.map((x) => `'${x}'`).join(', '), oldList);
      expect(v2).not.toBe(SCHEMA_V1);
      db.exec(v2);
      db.exec(`ALTER TABLE paired_devices ADD COLUMN trusted_until TEXT; ALTER TABLE paired_devices ADD COLUMN locked_at TEXT;
               ALTER TABLE paired_devices ADD COLUMN unlock_failures INTEGER NOT NULL DEFAULT 0`);
      db.run(`INSERT INTO meta (key, value) VALUES ('change_version', '7')`);
      db.run(`INSERT INTO profiles (id, created_at) VALUES (?, 'x')`, [LOCAL_OWNER_ID]);
      db.run(`INSERT INTO app_settings (owner_id, updated_at) VALUES (?, 'x')`, [LOCAL_OWNER_ID]);
      SYSTEM_DOCUMENT_CATEGORIES.forEach((c, i) =>
        db.run(`INSERT INTO document_categories (id, owner_id, code, name, sort_order, created_at) VALUES (?, NULL, ?, ?, ?, 'x')`, [systemCategoryId(i), c.code, c.name, i + 1]),
      );
      const co = (id: string, name: string, email: string | null, person: string | null) =>
        db.run(`INSERT INTO companies (id, owner_id, name, contact_person, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'x', 'x')`, [id, LOCAL_OWNER_ID, name, person, email]);
      co('11111111-1111-4111-8111-111111111111', 'Alpha Insurance', ' Legal@Alpha.co.in ', 'Sh. A');
      co('22222222-2222-4222-8222-222222222222', 'Beta Insurance', 'a@beta.com; b@beta.com', null);
      co('33333333-3333-4333-8333-333333333333', 'Gamma Insurance', 'not an email', null);
      co('44444444-4444-4444-8444-444444444444', 'Delta Insurance', null, 'Sh. D');
      db.run(`INSERT INTO cases (id, owner_id, case_code, company_id, appointment_date, case_title, claimant_name, created_at, updated_at)
              VALUES ('c1', ?, 'CMS-2026-00001', '11111111-1111-4111-8111-111111111111', '2026-01-01', 'T', 'C', 'x', 'x')`, [LOCAL_OWNER_ID]);
      for (let i = 0; i < 3; i++) {
        db.run(`INSERT INTO case_activity (owner_id, case_id, event_type, description, metadata, occurred_at) VALUES (?, 'c1', 'case_created', ?, '{}', ?)`, [
          LOCAL_OWNER_ID,
          `row ${i}`,
          `2026-01-0${i + 1}T00:00:00.000Z`,
        ]);
      }
      db.exec('PRAGMA user_version = 2');
      expect(() =>
        db.run(`INSERT INTO case_activity (owner_id, case_id, event_type, description, occurred_at) VALUES (?, 'c1', 'email_prepared', 'x', 'x')`, [LOCAL_OWNER_ID]),
      ).toThrow(/CHECK/);
      db.close();

      const db2 = openNodeDatabase(path);
      const engine = createEngine({ db: db2, files: createNodeFileStore(join(dir, 'files')) });
      expect(db2.get<{ user_version: number }>('PRAGMA user_version')?.user_version).toBe(SCHEMA_VERSION);
      expect(SCHEMA_VERSION).toBe(3);
      const rows = db2.all<{ id: number; description: string }>(`SELECT id, description FROM case_activity ORDER BY id`);
      expect(rows).toEqual([
        { id: 1, description: 'row 0' },
        { id: 2, description: 'row 1' },
        { id: 3, description: 'row 2' },
      ]);
      // index recreated, autoincrement continues, new event accepted
      expect(db2.get(`SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'case_activity_case_idx'`)).toBeTruthy();
      db2.run(`INSERT INTO case_activity (owner_id, case_id, event_type, description, occurred_at) VALUES (?, 'c1', 'email_prepared', 'x', 'x')`, [LOCAL_OWNER_ID]);
      expect(db2.get<{ id: number }>(`SELECT max(id) AS id FROM case_activity`)?.id).toBe(4);
      expect(db2.get<{ foreign_keys: number }>('PRAGMA foreign_keys')?.foreign_keys).toBe(1);
      expect(db2.all('PRAGMA foreign_key_check')).toEqual([]);
      // FK still enforced on the rebuilt table
      expect(() =>
        db2.run(`INSERT INTO case_activity (owner_id, case_id, event_type, description, occurred_at) VALUES (?, 'missing', 'email_prepared', 'x', 'x')`, [LOCAL_OWNER_ID]),
      ).toThrow(/FOREIGN KEY/);

      const contacts = await engine.list_email_contacts({});
      expect(contacts.map((c) => [c.company_id, c.email, c.name, c.default_field])).toEqual(
        expect.arrayContaining([
          ['11111111-1111-4111-8111-111111111111', 'legal@alpha.co.in', 'Sh. A', 'to'],
          ['22222222-2222-4222-8222-222222222222', 'a@beta.com', null, 'to'],
          ['22222222-2222-4222-8222-222222222222', 'b@beta.com', null, 'to'],
        ]),
      );
      expect(contacts).toHaveLength(3);
      const templates = await engine.list_email_templates({});
      expect(templates).toHaveLength(1);
      expect(templates[0]).toMatchObject({ id: DEFAULT_EMAIL_TEMPLATE_ID, name: 'Signed WS reminder', purpose: 'jawabdawa_pending', is_default: true });
      expect(templates[0]!.subject).toBe('Reminder: signed Written Statement pending – {company_name} – {case_count} case(s) [Ref {reference}]');
      expect(templates[0]!.body).toContain('{cases_table}');
      // idempotent
      migrate(db2);
      expect((await engine.list_email_contacts({})).length).toBe(3);
      expect((await engine.list_email_templates({})).length).toBe(1);
      engine.close();
      db2.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fresh databases get the tables and the default template', async () => {
    env = makeEnv();
    expect(await env.engine.list_email_templates({ purpose: 'jawabdawa_pending' })).toHaveLength(1);
    expect(await env.engine.list_email_contacts({})).toEqual([]);
    expect(await env.engine.get_change_version({})).toBe(0);
  });
});

describe('email contacts', () => {
  it('CRUD, normalisation, duplicates per scope, NOT_FOUND', async () => {
    env = makeEnv();
    const e = env.engine;
    const a = await addCompany(e, 'Alpha Insurance');
    const b = await addCompany(e, 'Beta Insurance');
    const c1 = await e.create_email_contact({ input: { company_id: a, email: '  Claims@Alpha.COM ', name: '  Mr. X ', designation: ' ', default_field: 'to' } });
    expect(c1).toMatchObject({ company_id: a, email: 'claims@alpha.com', name: 'Mr. X', designation: null, default_field: 'to' });
    expect(await err(() => e.create_email_contact({ input: { company_id: a, email: 'CLAIMS@alpha.com' } }))).toMatchObject({
      code: 'DUPLICATE',
      message: 'This email is already saved for this company.',
    });
    // same address in another company and globally is fine
    await e.create_email_contact({ input: { company_id: b, email: 'claims@alpha.com' } });
    const g = await e.create_email_contact({ input: { email: 'me@office.in', name: 'My office', default_field: 'bcc' } });
    expect(g.company_id).toBeNull();
    expect((await err(() => e.create_email_contact({ input: { company_id: null, email: 'ME@office.in' } }))).code).toBe('DUPLICATE');
    expect(await err(() => e.create_email_contact({ input: { email: 'nope' } }))).toMatchObject({ code: 'VALIDATION', message: 'Enter a valid email address.' });
    expect((await err(() => e.create_email_contact({ input: { email: 'a@b.com', default_field: 'x' as never } }))).code).toBe('VALIDATION');
    expect((await err(() => e.create_email_contact({ input: { email: 'a@b.com', company_id: '00000000-0000-4000-8000-00000000dead' } }))).code).toBe('NOT_FOUND');

    expect((await e.list_email_contacts({ company_id: a })).map((c) => c.email)).toEqual(['claims@alpha.com']);
    expect((await e.list_email_contacts({ company_id: a, include_global: true })).map((c) => c.email).sort()).toEqual(['claims@alpha.com', 'me@office.in']);
    expect((await e.list_email_contacts({ company_id: null })).map((c) => c.id)).toEqual([g.id]);
    expect(await e.list_email_contacts({})).toHaveLength(3);

    const u = await e.update_email_contact({ id: c1.id, patch: { designation: 'Claims Manager', default_field: null } });
    expect(u).toMatchObject({ designation: 'Claims Manager', default_field: null, email: 'claims@alpha.com', name: 'Mr. X' });
    // moving to a scope where the address exists → DUPLICATE
    expect((await err(() => e.update_email_contact({ id: c1.id, patch: { company_id: b } }))).code).toBe('DUPLICATE');
    expect((await err(() => e.update_email_contact({ id: c1.id, patch: { email: 'bad' } }))).code).toBe('VALIDATION');
    expect((await err(() => e.update_email_contact({ id: '00000000-0000-4000-8000-00000000dead', patch: {} }))).code).toBe('NOT_FOUND');
    await e.delete_email_contact({ id: c1.id });
    expect((await err(() => e.delete_email_contact({ id: c1.id }))).code).toBe('NOT_FOUND');
    // company delete cascades its contacts
    await e.delete_company({ id: b });
    expect((await e.list_email_contacts({})).map((c) => c.id)).toEqual([g.id]);
  });
});

describe('email templates', () => {
  it('one default per purpose, keep at least one, default passes on', async () => {
    env = makeEnv();
    const e = env.engine;
    const input = { purpose: 'jawabdawa_pending' as const, subject: 'S {reference}', body: 'B\r\nline  \n\n' };
    const t1 = await e.create_email_template({ input: { ...input, name: 'Alpha' } });
    expect(t1).toMatchObject({ is_default: false, body: 'B\nline' });
    expect((await err(() => e.create_email_template({ input: { ...input, name: 'alpha ' } }))).code).toBe('DUPLICATE');
    expect((await err(() => e.create_email_template({ input: { ...input, name: '' } }))).code).toBe('VALIDATION');
    expect((await err(() => e.create_email_template({ input: { ...input, name: 'X', purpose: 'other' as never } }))).code).toBe('VALIDATION');
    const t2 = await e.create_email_template({ input: { ...input, name: 'Beta', is_default: true } });
    let list = await e.list_email_templates({ purpose: 'jawabdawa_pending' });
    expect(list.map((t) => [t.name, t.is_default])).toEqual([
      ['Beta', true],
      ['Alpha', false],
      ['Signed WS reminder', false],
    ]);
    await e.update_email_template({ id: t1.id, patch: { is_default: true } });
    list = await e.list_email_templates({});
    expect(list.filter((t) => t.is_default).map((t) => t.id)).toEqual([t1.id]);
    // unsetting the default promotes the next one
    await e.update_email_template({ id: t1.id, patch: { is_default: false } });
    list = await e.list_email_templates({});
    expect(list.filter((t) => t.is_default)).toHaveLength(1);
    expect(list[0]!.id).not.toBe(t1.id);
    // deleting the default makes the next one default
    const def = list[0]!;
    await e.delete_email_template({ id: def.id });
    list = await e.list_email_templates({});
    expect(list).toHaveLength(2);
    expect(list.filter((t) => t.is_default)).toHaveLength(1);
    const remaining = list.map((t) => t.id);
    await e.delete_email_template({ id: remaining[1]! });
    expect(await err(() => e.delete_email_template({ id: remaining[0]! }))).toMatchObject({ code: 'VALIDATION', message: 'Keep at least one template.' });
    const last = (await e.list_email_templates({}))[0]!;
    expect(last.is_default).toBe(true);
    await e.update_email_template({ id: last.id, patch: { is_default: false } }); // the only one stays default
    expect((await e.list_email_templates({}))[0]!.is_default).toBe(true);
    const renamed = await e.update_email_template({ id: last.id, patch: { name: 'Renamed', subject: 'New' } });
    expect(renamed).toMatchObject({ name: 'Renamed', subject: 'New' });
    expect((await err(() => e.update_email_template({ id: '00000000-0000-4000-8000-00000000dead', patch: { name: 'x' } }))).code).toBe('NOT_FOUND');
    expect((await err(() => e.delete_email_template({ id: t2.id }))).code).toBe('NOT_FOUND');
  });
});

describe('jawabdawa pending reminders', () => {
  it('pending list matches the jawabdawa_pending queue, prepare renders the draft, log writes activity', async () => {
    env = makeEnv('2026-11-30T06:30:00.000Z'); // 30 Nov 2026 12:00 IST
    const e = env.engine;
    await e.update_profile({ full_name: 'Adv. Akash', phone: '9876543210', email: 'adv@example.com' });
    const a = await addCompany(e, 'Alpha Insurance');
    const b = await addCompany(e, 'Beta Insurance');
    const old = await pendingCase(env, a, 49, {
      case_number: 'MACP No. 529/2025',
      case_title: 'Lakshmi Devi vs. Mukesh Kumar (Owner) & Ors.',
      claimant_name: 'Lakshmi Devi',
      claim_number: 'CLM/NIA/500037',
    });
    const recent = await pendingCase(env, a, 3, { case_title: 'Second vs. Someone' });
    await pendingCase(env, b, 10);
    await newCase(e, a, { claim_number: 'OTHER-1' }); // not sent: not pending
    const signed = await pendingCase(env, b, 20, { claim_number: 'SIGNED-1' });
    await e.mark_jawabdawa_received({ p_case_id: signed.id }); // signed copy received: not pending

    const queue = await e.list_queue({ queue: 'jawabdawa_pending', page_size: 200 });
    const pending = await e.list_jawabdawa_pending_by_company({});
    expect(pending.reduce((n, p) => n + p.case_count, 0)).toBe(queue.total);
    expect(pending).toEqual([
      { company_id: a, company_name: 'Alpha Insurance', case_count: 2, oldest_days_pending: 49, contact_count: 0, last_reminder_at: null },
      { company_id: b, company_name: 'Beta Insurance', case_count: 1, oldest_days_pending: 10, contact_count: 0, last_reminder_at: null },
    ]);

    // contacts: company + global, grouped by default_field; deduplicated across fields
    await e.create_email_contact({ input: { company_id: a, email: 'legal@alpha.com', default_field: 'to' } });
    await e.create_email_contact({ input: { company_id: a, email: 'desk@alpha.com', default_field: 'cc' } });
    await e.create_email_contact({ input: { company_id: a, email: 'quiet@alpha.com', default_field: null } });
    await e.create_email_contact({ input: { email: 'office@me.in', default_field: 'bcc' } });
    await e.create_email_contact({ input: { email: 'legal@alpha.com', default_field: 'bcc' } }); // global dup of a To address
    await e.create_email_contact({ input: { company_id: b, email: 'b@beta.com', default_field: 'to' } });

    // attachments: every non-deleted document of the cases; WS documents suggested and listed first
    const up = async (caseId: string, code: string, name: string) =>
      e.addDocumentFromBytes({ case_id: caseId, category_id: catId(code), file_name: name, bytes: new TextEncoder().encode(name) });
    const d1 = await up(old.id, 'jawabdawa_draft', 'draft-1.docx');
    env.advance(1000);
    const fir = await up(old.id, 'fir', 'fir.png');
    env.advance(1000);
    const d2 = await up(old.id, 'jawabdawa_draft', 'draft-2.docx');
    env.advance(1000);
    const d3 = await up(old.id, 'jawabdawa_draft', 'draft-3.docx');
    await e.soft_delete_document({ p_document_id: d3.document_id } as never);
    const s1 = await up(recent.id, 'jawabdawa_signed', 'signed.pdf');

    const draft = await e.prepare_jawabdawa_reminder({ company_id: a });
    expect(draft.reference).toMatch(/^WS-[0-9A-HJKMNP-TV-Z]{5}$/);
    expect(draft.company).toEqual({ id: a, name: 'Alpha Insurance' });
    expect(draft.template).toEqual({ id: DEFAULT_EMAIL_TEMPLATE_ID, name: 'Signed WS reminder' });
    expect(draft.subject).toBe(`Reminder: signed Written Statement pending – Alpha Insurance – 2 case(s) [Ref ${draft.reference}]`);
    expect(draft.cases.map((c) => c.id)).toEqual([old.id, recent.id]); // oldest first
    expect(draft.body).toContain(
      `1. MACP No. 529/2025 – Lakshmi Devi vs. Mukesh Kumar (Owner) & Ors. – Claim no. CLM/NIA/500037 – Case ID ${old.code} – WS sent on 12 Oct 2026 (49 days ago)`,
    );
    expect(draft.body).toContain(`2. Second vs. Someone – Case ID ${recent.code} – WS sent on 27 Nov 2026 (3 days ago)`);
    expect(draft.body).toContain(`Please keep the reference ${draft.reference} in your reply.`);
    expect(draft.body.endsWith('Regards,\nAdv. Akash\n+91 98765 43210')).toBe(true);
    expect(draft.body).not.toMatch(/\{[a-z_]+\}/);
    expect(draft.attachments.map((x) => [x.document_id, x.case_code, x.category_code, x.suggested])).toEqual([
      [d2.document_id, old.code, 'jawabdawa_draft', true],
      [d1.document_id, old.code, 'jawabdawa_draft', true],
      [fir.document_id, old.code, 'fir', false],
      [s1.document_id, recent.code, 'jawabdawa_signed', true],
    ]);
    expect(draft.attachments[0]).toMatchObject({ category_name: 'Jawabdawa – Draft', file_name: 'draft-2.docx' });
    expect(draft.attachments.every((x) => typeof x.uploaded_at === 'string')).toBe(true);
    expect(draft.recipients).toEqual({ to: ['legal@alpha.com'], cc: ['desk@alpha.com'], bcc: ['office@me.in'] });
    expect(draft.cases[0]).toMatchObject({ reminder_count: 0, last_reminder_at: null, last_reference: null, days_pending: 49, claimant_name: 'Lakshmi Devi' });
    // fresh reference per draft; nothing written
    const v = await e.get_change_version({});
    const again = await e.prepare_jawabdawa_reminder({ company_id: a, case_ids: [recent.id] });
    expect(again.cases.map((c) => c.id)).toEqual([recent.id]);
    expect(again.subject).toContain('1 case(s)');
    expect(await e.get_change_version({})).toBe(v);

    // errors
    expect((await err(() => e.prepare_jawabdawa_reminder({ company_id: a, case_ids: [signed.id] }))).code).toBe('VALIDATION');
    expect((await err(() => e.prepare_jawabdawa_reminder({ company_id: a, case_ids: [] }))).code).toBe('VALIDATION');
    expect((await err(() => e.prepare_jawabdawa_reminder({ company_id: '00000000-0000-4000-8000-00000000dead' }))).code).toBe('NOT_FOUND');
    expect((await err(() => e.prepare_jawabdawa_reminder({ company_id: a, template_id: '00000000-0000-4000-8000-00000000dead' }))).code).toBe('NOT_FOUND');
    const c = await addCompany(e, 'Gamma Insurance');
    expect((await err(() => e.prepare_jawabdawa_reminder({ company_id: c }))).code).toBe('VALIDATION');

    // custom template with every placeholder + unknown ones left as typed
    const t = await e.create_email_template({
      input: {
        name: 'All',
        purpose: 'jawabdawa_pending',
        subject: '{company_name} {case_count} {reference} {unknown}',
        body: '{advocate_name}|{advocate_phone}|{advocate_email}|{today}|{case_count}|{nope}',
      },
    });
    const d = await e.prepare_jawabdawa_reminder({ company_id: b, template_id: t.id });
    expect(d.subject).toBe(`Beta Insurance 1 ${d.reference} {unknown}`);
    expect(d.body).toBe('Adv. Akash|+91 98765 43210|adv@example.com|30 Nov 2026|1|{nope}');
    expect(d.recipients).toEqual({ to: ['b@beta.com'], cc: [], bcc: ['legal@alpha.com', 'office@me.in'] });
    expect(d.attachments).toEqual([]);

    // log → activity per case, one change_version bump
    const v0 = await e.get_change_version({});
    env.advance(60_000);
    await e.log_email_prepared({
      case_ids: [old.id, recent.id, old.id],
      reference: draft.reference,
      subject: draft.subject,
      template_name: 'Signed WS reminder',
      to: ['Legal@Alpha.com'],
      cc: ['desk@alpha.com'],
      bcc: [],
      attachment_count: 2,
    });
    expect(await e.get_change_version({})).toBe(v0 + 1);
    const act = (await e.get_activity({ case_id: old.id })).filter((x) => x.event_type === 'email_prepared');
    expect(act).toHaveLength(1);
    expect(act[0]!.description).toBe(`Reminder email prepared (Ref ${draft.reference}) to legal@alpha.com; cc desk@alpha.com`);
    expect(act[0]!.metadata).toEqual({
      reference: draft.reference,
      subject: draft.subject,
      template_name: 'Signed WS reminder',
      to: ['legal@alpha.com'],
      cc: ['desk@alpha.com'],
      bcc: [],
      attachment_count: 2,
    });
    const loggedAt = act[0]!.occurred_at;
    env.advance(60_000);
    await e.log_email_prepared({ case_ids: [old.id], reference: 'WS-22222', subject: 's', template_name: 't', to: [], cc: [], bcc: [], attachment_count: 0 });
    const after = await e.prepare_jawabdawa_reminder({ company_id: a });
    expect(after.cases.find((x) => x.id === old.id)).toMatchObject({ reminder_count: 2, last_reference: 'WS-22222' });
    expect(after.cases.find((x) => x.id === recent.id)).toMatchObject({ reminder_count: 1, last_reminder_at: loggedAt, last_reference: draft.reference });
    const list2 = await e.list_jawabdawa_pending_by_company({});
    expect(list2[0]).toMatchObject({ company_id: a, contact_count: 3, last_reminder_at: env.clock.now.toISOString() });
    expect(list2[1]).toMatchObject({ company_id: b, contact_count: 1, last_reminder_at: null });

    // log validation
    expect((await err(() => e.log_email_prepared({ case_ids: ['00000000-0000-4000-8000-00000000dead'], reference: 'R', subject: '', template_name: '', to: [], cc: [], bcc: [], attachment_count: 0 }))).code).toBe('NOT_FOUND');
    expect((await err(() => e.log_email_prepared({ case_ids: [old.id], reference: 'R', subject: '', template_name: '', to: ['bad'], cc: [], bcc: [], attachment_count: 0 }))).code).toBe('VALIDATION');
    expect((await err(() => e.log_email_prepared({ case_ids: [], reference: 'R', subject: '', template_name: '', to: [], cc: [], bcc: [], attachment_count: 0 }))).code).toBe('VALIDATION');
    expect((await err(() => e.log_email_prepared({ case_ids: [old.id], reference: ' ', subject: '', template_name: '', to: [], cc: [], bcc: [], attachment_count: 0 }))).code).toBe('VALIDATION');
  });

  it('reminders before the WS was (re)sent are not counted; explicit template id', async () => {
    env = makeEnv('2026-11-30T06:30:00.000Z');
    const e = env.engine;
    const a = await addCompany(e, 'Alpha Insurance');
    const c = await pendingCase(env, a, 5);
    await e.log_email_prepared({ case_ids: [c.id], reference: 'WS-AAAAA', subject: 's', template_name: 't', to: [], cc: [], bcc: [], attachment_count: 0 });
    expect((await e.prepare_jawabdawa_reminder({ company_id: a })).cases[0]!.reminder_count).toBe(1);
    // pretend the WS was sent after the reminder (e.g. re-sent after a transfer)
    e.db.run(`UPDATE jawabdawa_tracking SET sent_at = ? WHERE case_id = ?`, [new Date(env.clock.now.getTime() + 1000).toISOString(), c.id]);
    expect((await e.prepare_jawabdawa_reminder({ company_id: a })).cases[0]).toMatchObject({ reminder_count: 0, last_reference: null });
    // (a purpose mismatch cannot be set up yet: EMAIL_TEMPLATE_PURPOSES has one value and the column has a CHECK)
    const t = (await e.list_email_templates({}))[0]!;
    expect((await e.prepare_jawabdawa_reminder({ company_id: a, template_id: t.id })).template.id).toBe(t.id);
  });
});

describe('pure helpers', () => {
  it('renderTemplate replaces known placeholders in one pass', () => {
    expect(renderTemplate('{a} {b} {a}', { a: '{b}', b: 'x' })).toBe('{b} x {b}');
  });
  it('casesTable omits missing parts', () => {
    expect(
      casesTable([
        { id: '1', case_code: 'CMS-2026-00001', case_number: null, case_title: '', claimant_name: 'Ram', claim_number: null, sent_at: null, days_pending: null, reminder_count: 0, last_reminder_at: null, last_reference: null },
        { id: '2', case_code: 'CMS-2026-00002', case_number: 'MACP 1/2026', case_title: 'A vs B', claimant_name: 'A', claim_number: 'C1', sent_at: '2026-11-29T20:00:00Z', days_pending: 0, reminder_count: 0, last_reminder_at: null, last_reference: null },
        { id: '3', case_code: 'CMS-2026-00003', case_number: null, case_title: 'X', claimant_name: 'X', claim_number: null, sent_at: '2026-11-28T20:00:00Z', days_pending: 1, reminder_count: 0, last_reminder_at: null, last_reference: null },
      ]),
    ).toBe(
      '1. Ram – Case ID CMS-2026-00001\n' +
        '2. MACP 1/2026 – A vs B – Claim no. C1 – Case ID CMS-2026-00002 – WS sent on 30 Nov 2026 (today)\n' +
        '3. X – Case ID CMS-2026-00003 – WS sent on 29 Nov 2026 (1 day ago)',
    );
  });
});

describe('demo seed', () => {
  it('has contacts and the pending list matches the queue', async () => {
    env = makeEnv();
    await seedDemo(env.engine);
    const pending = await env.engine.list_jawabdawa_pending_by_company({});
    const queue = await env.engine.list_queue({ queue: 'jawabdawa_pending', page_size: 200 });
    expect(pending.reduce((n, p) => n + p.case_count, 0)).toBe(queue.total);
    expect(queue.total).toBeGreaterThan(0);
    for (const p of pending) {
      expect(p.contact_count).toBeGreaterThan(0);
      const rows = queue.rows.filter((r) => r.company_id === p.company_id);
      expect(p.case_count).toBe(rows.length);
      expect(p.oldest_days_pending).toBe(Math.max(...rows.map((r) => r.days_pending ?? 0)));
      const d = await env.engine.prepare_jawabdawa_reminder({ company_id: p.company_id });
      expect(d.recipients.to.length).toBeGreaterThan(0);
      expect(d.cases).toHaveLength(p.case_count);
    }
  });
});
