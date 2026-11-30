import { afterEach, describe, expect, it } from 'vitest';
import { countDemoData, DEMO_COMPANY_IDS, removeDemoData, seedDemo } from '../seed/demo';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { type TestEnv, addCompany, err, makeEnv, newCase } from './helpers';

let env: TestEnv;
afterEach(() => env.cleanup());

describe('seedDemo', () => {
  it('loads 6 companies, 40 cases in every state, 31 real documents and notifications', async () => {
    env = makeEnv();
    const e = env.engine;
    await seedDemo(e);
    const companies = await e.list_companies({});
    expect(companies.length).toBe(6);
    expect(companies.filter((c) => c.status === 'inactive').map((c) => c.name)).toEqual(['Bajaj Allianz General Insurance Co. Ltd.']);
    const d = await e.get_dashboard({});
    expect(d.counts.total).toBe(40);
    for (const k of ['my_allocated', 'vakalatnama_pending', 'jawabdawa_pending', 'jawabdawa_to_send', 'registration_pending', 'registration_awaiting_decision', 'archived', 'overdue', 'unread_notifications'] as const) {
      expect(d.counts[k]).toBeGreaterThan(0);
    }
    const all = (await e.list_queue({ queue: 'all', page_size: 200 })).rows;
    expect(new Set(all.map((r) => r.lifecycle))).toEqual(new Set(['allocated', 'registration_pending', 'closed', 'archived']));
    expect(new Set(all.map((r) => r.registration_status))).toEqual(new Set(['not_sent', 'sent', 'received_awaiting_decision', 'transferred', 'assigned_to_other']));
    expect(new Set(all.map((r) => r.jawabdawa_stage))).toEqual(new Set(['pending_preparation', 'prepared', 'sent_to_company', 'signed_received']));
    const docs = e.db.all<{ storage_path: string; size_bytes: number; mime_type: string }>('SELECT storage_path, size_bytes, mime_type FROM case_documents');
    expect(docs.length).toBe(31);
    for (const doc of docs.slice(0, 5)) expect(await e.files.size(doc.storage_path)).toBe(doc.size_bytes);
    const pdf = docs.find((x) => x.mime_type === 'application/pdf')!;
    const head = new TextDecoder().decode((await e.files.readBytes(pdf.storage_path)).slice(0, 8));
    expect(head).toBe('%PDF-1.4');
    const png = docs.find((x) => x.mime_type === 'image/png')!;
    expect(Array.from((await e.files.readBytes(png.storage_path)).slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect((await e.list_categories({})).some((c) => c.name === 'Postmortem Report')).toBe(true);
    expect((await e.list_notifications({})).total).toBeGreaterThan(40);
    expect((await e.runDailyJobs()).overdue_created).toBe(0); // seed already generated today's alerts
    const r = await e.get_report({ p_report: 'ageing' });
    expect(r.rows.length).toBe(d.counts.overdue);
    expect((await err(() => seedDemo(e))).code).toBe('VALIDATION');
  });

  it('is deterministic for a given now', async () => {
    env = makeEnv();
    const a = makeEnv();
    await seedDemo(env.engine, { now: new Date('2026-06-15T05:00:00Z') });
    await seedDemo(a.engine, { now: new Date('2026-06-15T05:00:00Z') });
    const strip = (rows: Record<string, unknown>[]) => rows.map(({ id: _i, ...r }) => r);
    const x = strip((await env.engine.list_queue({ queue: 'all', page_size: 200, sort: { column: 'case_code', ascending: true } })).rows as never);
    const y = strip((await a.engine.list_queue({ queue: 'all', page_size: 200, sort: { column: 'case_code', ascending: true } })).rows as never);
    expect(x).toEqual(y);
    a.cleanup();
  });

  it('removeDemoData removes only sample cases, their files and unused sample companies', async () => {
    env = makeEnv();
    const e = env.engine;
    await seedDemo(e);
    expect(countDemoData(e)).toEqual({ cases: 40, companies: 6 });
    // a real case typed by the user under a demo company, and one under the user's own company
    const mine = await newCase(e, DEMO_COMPANY_IDS[0]!, { case_title: 'Real vs. Case', claimant_name: 'Real Person', description: 'My own case' }, { dup: true });
    const own = await addCompany(e, 'My Own Insurer');
    const mine2 = await newCase(e, own, { case_title: 'Other vs. Case', claimant_name: 'Other Person' }, { dup: true });
    const countFiles = () => readdirSync(join(env!.dir, 'files'), { recursive: true, withFileTypes: true }).filter((d) => d.isFile()).length;
    const keysBefore = countFiles();
    expect(keysBefore).toBeGreaterThan(0);

    const r = await removeDemoData(e);
    expect(r.cases).toBe(40);
    expect(r.companies).toBe(5); // the company that still has the user's case stays
    expect(r.files).toBe(keysBefore);
    const left = (await e.list_queue({ queue: 'all' })).rows.map((c) => c.id).sort();
    expect(left).toEqual([mine.id, mine2.id].sort());
    expect(countFiles()).toBe(0);
    expect(countDemoData(e)).toEqual({ cases: 0, companies: 1 });
    expect((await e.get_dashboard({})).counts.total).toBe(2);
  });

  it('restarts case numbers when nothing is left', async () => {
    env = makeEnv();
    const e = env.engine;
    await seedDemo(e);
    await removeDemoData(e);
    const c = await newCase(e, await addCompany(e, 'Fresh Co'));
    expect(c.code).toMatch(/-00001$/);
  });
});
