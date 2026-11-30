import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addDays, todayIst } from '../core/ist';
import { type TestEnv, addCompany, err, makeEnv, newCase } from './helpers';

let env: TestEnv;
let f1: string;
let f2: string;
let c1: string;
let c2: string;
let c3: string;

beforeEach(async () => {
  env = makeEnv();
  const e = env.engine;
  f1 = await addCompany(e, 'Read Co');
  f2 = await addCompany(e, 'Second Co');
  const t = todayIst(env.clock.now);
  c1 = (await newCase(e, f1, {
    appointment_date: addDays(t, -20), case_title: 'Ramesh Yadav vs. Shiv Roadways', claimant_name: 'Ramesh Yadav',
    vehicle_reg_no: 'UP32 AB 1234', claim_number: 'CLM-9001',
  })).id;
  env.advance(1000);
  c2 = (await newCase(e, f2, { appointment_date: addDays(t, -3), case_title: 'Sunita Devi vs. Gupta Logistics', claimant_name: 'Sunita Devi' }, { reg: true })).id;
  env.advance(1000);
  c3 = (await newCase(e, f1, { appointment_date: addDays(t, -40), case_title: 'Irfan vs. Bharat Carriers', claimant_name: 'Mohd Irfan' })).id;
  env.advance(1000);
  await e.close_case({ p_case_id: c3, p_reason: 'settled' });
  env.advance(1000);
});
afterEach(() => env.cleanup());

describe('views / thresholds', () => {
  it('vakalatnama_pending ages from appointment_date; all has null/false', async () => {
    const v = (await env.engine.list_queue({ queue: 'vakalatnama_pending' })).rows.find((r) => r.id === c1)!;
    expect([v.days_pending, v.is_overdue]).toEqual([20, true]);
    const a = (await env.engine.list_queue({ queue: 'all' })).rows.find((r) => r.id === c1)!;
    expect([a.days_pending, a.is_overdue]).toEqual([null, false]);
    expect(Object.keys(a)).not.toContain('_decided_at');
  });
});

describe('get_dashboard', () => {
  it('has month KPIs over the last 6 IST months', async () => {
    const k = (await env.engine.get_dashboard({})).kpis!;
    const month = todayIst(env.clock.now).slice(0, 7);
    expect(k.month).toBe(month);
    expect(k.monthly).toHaveLength(6);
    expect(k.monthly[5]!.month).toBe(month);
    expect(k.monthly.map((m) => m.month)).toEqual([...k.monthly.map((m) => m.month)].sort());
    expect(k.new_this_month).toBe(k.monthly[5]!.new_cases);
    expect(k.new_last_month).toBe(k.monthly[4]!.new_cases);
    expect(k.new_this_month + k.new_last_month).toBeLessThanOrEqual(3);
    expect(k.monthly.reduce((n, m) => n + m.new_cases, 0)).toBe(3);
    expect(k.completed_this_month).toBe(1);
    expect(k.documents_this_month).toBeGreaterThanOrEqual(0);
  });

  it('has the SQL shape, counts and distribution', async () => {
    const d = await env.engine.get_dashboard({});
    expect(Object.keys(d).sort()).toEqual(['company_distribution', 'counts', 'kpis', 'overdue', 'recent_added', 'recent_documents', 'recent_updated']);
    expect(d.counts).toEqual({
      total: 3, active: 2, my_allocated: 1, vakalatnama_pending: 1, jawabdawa_pending: 0, jawabdawa_to_send: 1,
      registration_pending: 1, registration_awaiting_decision: 0, archived: 1, overdue: 2, unread_notifications: 4,
    });
    expect(d.overdue.map((o) => o.queue).sort()).toEqual(['jawabdawa_to_send', 'vakalatnama_pending']);
    expect(d.recent_added.length).toBe(3);
    expect(d.recent_added[0]!.id).toBe(c3);
    expect(d.recent_updated[0]!.id).toBe(c3);
    expect(Object.keys(d.recent_added[0]!)).toEqual(expect.arrayContaining(['id', 'case_code', 'company_name', 'last_updated_at', 'days_pending', 'is_overdue']));
    expect(d.company_distribution).toEqual([
      { company_id: f1, company_name: 'Read Co', active: 1, total: 2 },
      { company_id: f2, company_name: 'Second Co', active: 1, total: 1 },
    ]);
    expect(d.recent_documents).toEqual([]);
  });
});

describe('search_cases', () => {
  const s = (q: string | null, f: Record<string, unknown> = {}, limit?: number, offset?: number) =>
    env.engine.search_cases({ p_query: q, p_filters: f, p_limit: limit, p_offset: offset });
  it('matches the SQL semantics', async () => {
    const code1 = (await env.engine.get_case({ id: c1 })).case_code;
    expect((await s('ramesh')).map((r) => r.case_code)).toEqual([code1]);
    expect((await s('up32ab')).length).toBe(1);
    expect((await s('up 32-ab 12')).length).toBe(1);
    expect((await s('second co')).length).toBe(1);
    expect((await s('clm-9001')).length).toBe(1);
    expect((await s('100%')).length).toBe(0);
    expect((await s('_')).length).toBe(0);
    expect((await s(null, { lifecycle: ['allocated', 'closed'] })).length).toBe(2);
    expect((await s(null, { lifecycle: 'closed' })).length).toBe(1);
    expect((await s(null, { company_id: f2 })).length).toBe(1);
    expect((await s(null, { appointment_from: addDays(todayIst(env.clock.now), -25) })).length).toBe(2);
    expect((await s(null, { created_from: todayIst(env.clock.now), created_to: todayIst(env.clock.now) })).length).toBe(3);
    expect((await s(null, { created_to: addDays(todayIst(env.clock.now), -1) })).length).toBe(0);
    expect((await s(null, { registration_status: 'sent' })).map((r) => r.id)).toEqual([c2]);
    const one = await s(null, {}, 1, 0);
    expect(one.length).toBe(1);
    expect(one[0]!.total_count).toBe(3);
    const all = await s(null);
    expect(all.map((r) => r.last_updated_at)).toEqual([...all.map((r) => r.last_updated_at)].sort().reverse());
    expect(await err(() => s(null, { company_id: 'nope' }))).toMatchObject({ code: 'VALIDATION', message: 'invalid filter value' });
    expect((await err(() => s(null, { appointment_from: '2026-13-01' }))).message).toBe('invalid filter value');
    expect((await err(() => env.engine.search_cases({ p_filters: [] as never }))).message).toBe('p_filters must be a JSON object');
  });
});

describe('list_queue', () => {
  it('pages, sorts (nulls last, id tie-break), filters and searches like listQueue', async () => {
    const e = env.engine;
    const p = await e.list_queue({ queue: 'all', page: 1, page_size: 2 });
    expect([p.total, p.page, p.pageSize, p.pageCount, p.rows.length]).toEqual([3, 1, 2, 2, 2]);
    expect(p.rows[0]!.id).toBe(c3); // last_updated_at desc
    const p2 = await e.list_queue({ queue: 'all', page: 2, page_size: 2 });
    expect(p2.rows.length).toBe(1);
    const asc = await e.list_queue({ queue: 'all', sort: { column: 'case_title', ascending: true } });
    expect(asc.rows.map((r) => r.claimant_name)).toEqual(['Mohd Irfan', 'Ramesh Yadav', 'Sunita Devi']);
    const byLife = await e.list_queue({ queue: 'all', sort: { column: 'lifecycle', ascending: true } });
    expect(byLife.rows.map((r) => r.lifecycle)).toEqual(['allocated', 'registration_pending', 'closed']);
    const byNum = await e.list_queue({ queue: 'all', sort: { column: 'claim_number', ascending: false } });
    expect(byNum.rows[0]!.claim_number).toBe('CLM-9001');
    expect(byNum.rows[2]!.claim_number).toBeNull();
    expect((await e.list_queue({ queue: 'all', filters: { company_id: f1 } })).total).toBe(2);
    expect((await e.list_queue({ queue: 'all', filters: { lifecycle: ['closed'] } })).total).toBe(1);
    expect((await e.list_queue({ queue: 'all', search: 'gupta' })).rows.map((r) => r.id)).toEqual([c2]);
    expect((await e.list_queue({ queue: 'all', search: 'UP32 AB' })).total).toBe(0); // plain ilike, like the old listQueue
    expect((await e.list_queue({ queue: 'all', search: 'up32ab' })).total).toBe(1);
    expect((await e.list_queue({ queue: 'archived' })).rows.map((r) => r.id)).toEqual([c3]);
    expect((await e.list_queue({ queue: 'vakalatnama_pending', sort: { column: 'days_pending', ascending: false } })).rows[0]!.days_pending).toBe(20);
    expect((await e.list_queue({ queue: 'all', page_size: 1000 })).pageSize).toBe(200);
    expect((await err(() => e.list_queue({ queue: 'nope' as never }))).message).toBe('Unknown queue: nope');
    expect(await err(() => e.list_queue({ queue: 'all', filters: { appointment_from: '2026-13-01' } }))).toMatchObject({ code: 'VALIDATION', message: 'appointment_from has an invalid value' });
    expect((await err(() => e.list_queue({ queue: 'all', filters: { created_to: '2026-02-30' } }))).code).toBe('VALIDATION');
    expect((await err(() => e.get_report({ p_report: 'total_cases', p_from: '2026-13-01' }))).code).toBe('VALIDATION');
  });
});

describe('get_report', () => {
  it('returns ReportData for all 9 types with SQL rows', async () => {
    const e = env.engine;
    const types = ['total_cases', 'company_wise', 'vakalatnama_pending', 'jawabdawa_pending', 'jawabdawa_to_send', 'registration_pending', 'archived_cases', 'month_wise_allocation', 'ageing'] as const;
    for (const t of types) {
      const r = await e.get_report({ p_report: t });
      expect(Object.keys(r).sort()).toEqual(['columns', 'filters', 'generated_at', 'rows', 'title']);
      expect(r.columns.length).toBeGreaterThan(0);
      expect(Array.isArray(r.rows)).toBe(true);
      for (const row of r.rows) expect(Object.keys(row).sort()).toEqual(r.columns.map((c) => c.key).sort());
    }
    const today = todayIst(env.clock.now);
    expect((await e.get_report({ p_report: 'total_cases' })).rows.length).toBe(3);
    expect((await e.get_report({ p_report: 'total_cases', p_from: addDays(today, -25), p_to: today })).rows.length).toBe(2);
    const tc = await e.get_report({ p_report: 'total_cases', p_company_id: f2 });
    expect(tc.filters).toEqual({ from: null, to: null, company_id: f2, company_name: 'Second Co' });
    expect(tc.rows[0]).toMatchObject({ status: 'Registration Pending', vakalatnama: 'Pending Receipt', registration: 'Sent for Registration', created_on: today });
    expect((await e.get_report({ p_report: 'company_wise' })).rows[0]).toEqual({
      company_name: 'Read Co', company_status: 'Active', total: 2, allocated: 1, registration_pending: 0, closed: 1, archived: 0,
    });
    const ageing = await e.get_report({ p_report: 'ageing' });
    expect(ageing.rows.length).toBe(2);
    expect(ageing.rows[0]).toMatchObject({ days_pending: 20, pending_since: addDays(today, -20) });
    expect(ageing.rows.map((r) => r.queue).sort()).toEqual(['Jawabdawa To Be Sent', 'Vakalatnama Pending']);
    expect(ageing.rows.find((r) => r.queue === 'Vakalatnama Pending')!.threshold_days).toBe(15);
    expect((await e.get_report({ p_report: 'archived_cases' })).rows[0]).toMatchObject({ reason: 'Settled', status: 'Closed', status_date: today });
    const vp = await e.get_report({ p_report: 'vakalatnama_pending' });
    expect(vp.rows[0]).toMatchObject({ days_pending: 20, overdue: 'Yes' });
    const rp = await e.get_report({ p_report: 'registration_pending' });
    expect(rp.rows[0]).toMatchObject({ registration: 'Sent for Registration', sent_on: today, days_pending: 0, overdue: 'No' });
    const mw = await e.get_report({ p_report: 'month_wise_allocation' });
    expect(mw.rows.reduce((n, r) => n + Number(r.total), 0)).toBe(3);
    expect(String(mw.rows[0]!.month)).toMatch(/^[A-Z][a-z]{2} \d{4}$/);
    expect(mw.title).toBe('Month-wise Case Allocation');
    expect(await err(() => e.get_report({ p_report: 'nope' as never }))).toMatchObject({ code: 'VALIDATION', message: 'unknown report type nope' });
    expect((await err(() => e.get_report({ p_report: 'ageing', p_from: '2026-02-01', p_to: '2026-01-01' }))).message).toBe('from date must be on or before to date');
    expect((await err(() => e.get_report({ p_report: 'ageing', p_company_id: '00000000-0000-4000-8000-0000000000aa' }))).code).toBe('NOT_FOUND');
  });

  it('exportReport renders XLSX through the reports module', async () => {
    const f = await env.engine.exportReport({ report: 'total_cases', format: 'xlsx' }, env.platform);
    expect(f.mime_type).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(f.file_name).toMatch(/^total_cases_\d{4}-\d{2}-\d{2}\.xlsx$/);
    expect((await err(() => env.engine.exportReport({ report: 'total_cases', format: 'pdf' }, env.platform))).code).toBe('UNKNOWN');
    expect((await err(() => env.engine.exportReport({ report: 'x', format: 'xlsx' } as never, env.platform))).code).toBe('VALIDATION');
  });
});

describe('notifications', () => {
  it('lists, marks one / all read, and the overdue job is idempotent per IST day', async () => {
    const e = env.engine;
    const list = await e.list_notifications({});
    expect(list.total).toBe(4);
    expect(list.pageSize).toBe(20);
    const oldest = list.rows[list.rows.length - 1]!;
    await e.mark_notification_read({ p_id: oldest.id });
    expect((await err(() => e.mark_notification_read({ p_id: '00000000-0000-4000-8000-0000000000aa' }))).code).toBe('NOT_FOUND');
    expect(await e.mark_all_notifications_read({})).toBe(3);
    expect(await e.mark_all_notifications_read({})).toBe(0);
    expect(await e.unread_notification_count({})).toBe(0);

    await e.update_settings({ vakalatnama_days: 30, jawabdawa_sent_days: 10, registration_days: 30 });
    expect((await e.list_queue({ queue: 'vakalatnama_pending' })).rows.find((r) => r.id === c1)!.is_overdue).toBe(false);
    await e.update_settings({ vakalatnama_days: 15, jawabdawa_sent_days: 10, registration_days: 30 });

    const r1 = await e.runDailyJobs();
    expect(r1.overdue_created).toBe(2);
    expect((await e.runDailyJobs()).overdue_created).toBe(0);
    const od = (await e.list_notifications({ unread_only: true })).rows;
    const today = todayIst(env.clock.now);
    const vak = od.find((n) => n.type === 'overdue_vakalatnama')!;
    const code1 = (await e.get_case({ id: c1 })).case_code;
    expect(vak).toMatchObject({
      title: `Vakalatnama overdue: ${code1}`,
      body: 'Ramesh Yadav vs. Shiv Roadways – vakalatnama pending for 20 days',
      dedupe_key: `overdue_vakalatnama:${c1}:${today}`,
      case_id: c1,
    });
    expect(od.find((n) => n.type === 'overdue_jawabdawa')!.title).toBe(`Jawabdawa overdue: ${code1}`);
    // next IST day: new alerts
    env.advance(86_400_000);
    expect((await e.runDailyJobs()).overdue_created).toBe(2);
    expect((await e.list_notifications({ unread_only: true, page: 1, page_size: 1 })).pageCount).toBe(4);
  });
});

describe('companies, categories, settings, profile', () => {
  it('company CRUD with duplicate / in-use rules', async () => {
    const e = env.engine;
    expect(await err(() => e.create_company({ input: { name: '  read co ' } }))).toMatchObject({ code: 'DUPLICATE', message: 'A company with this name already exists.' });
    expect((await err(() => e.create_company({ input: { name: 'X' } }))).code).toBe('VALIDATION');
    expect((await err(() => e.create_company({ input: { name: 'Mail Co', email: 'not-an-email' } }))).code).toBe('VALIDATION');
    const nc = await e.create_company({ input: { name: 'New Co', email: '', contact_person: 'Ms. A' } });
    expect([nc.email, nc.status, nc.owner_id]).toEqual([null, 'active', '00000000-0000-4000-8000-000000000001']);
    expect((await e.list_companies({})).map((c) => c.name)).toEqual(['New Co', 'Read Co', 'Second Co']);
    expect((await e.list_companies({ search: 'ms. a' })).map((c) => c.name)).toEqual(['New Co']);
    const upd = await e.update_company({ id: nc.id, patch: { status: 'inactive' } });
    expect(upd.status).toBe('inactive');
    expect(upd.name).toBe('New Co');
    expect((await e.list_companies({ status: 'inactive' })).length).toBe(1);
    expect((await err(() => e.update_company({ id: nc.id, patch: { name: 'second co' } }))).code).toBe('DUPLICATE');
    await e.update_company({ id: nc.id, patch: { name: 'NEW CO' } });
    expect((await e.get_company({ id: nc.id })).name).toBe('NEW CO');
    expect((await err(() => e.update_company({ id: '00000000-0000-4000-8000-0000000000aa', patch: { name: 'Zed' } }))).code).toBe('NOT_FOUND');
    expect(await e.company_case_count({ company_id: f1 })).toBe(2);
    expect(await err(() => e.delete_company({ id: f1 }))).toMatchObject({ code: 'VALIDATION', message: 'Company has cases; mark it Inactive instead.' });
    await e.delete_company({ id: nc.id });
    expect((await err(() => e.get_company({ id: nc.id }))).code).toBe('NOT_FOUND');
  });

  it('custom categories', async () => {
    const e = env.engine;
    const c = await e.create_category({ name: '  Postmortem Report ' });
    expect([c.name, c.owner_id !== null, c.code]).toEqual(['Postmortem Report', true, null]);
    const all = await e.list_categories({});
    expect(all[all.length - 1]!.id).toBe(c.id);
    expect((await err(() => e.create_category({ name: 'postmortem report' }))).code).toBe('DUPLICATE');
    expect((await err(() => e.create_category({ name: 'fir' }))).code).toBe('DUPLICATE');
    expect((await err(() => e.create_category({ name: 'x' }))).message).toBe('Category name must be 2–100 characters.');
  });

  it('settings and profile', async () => {
    const e = env.engine;
    expect((await e.update_settings({ vakalatnama_days: 20, jawabdawa_sent_days: 5, registration_days: 45 })).registration_days).toBe(45);
    expect((await err(() => e.update_settings({ vakalatnama_days: 0, jawabdawa_sent_days: 5, registration_days: 45 }))).code).toBe('VALIDATION');
    const p = await e.update_profile({ full_name: ' Adv. Test ', email: 'a@b.in', phone: ' 098765-00001 ' });
    expect([p.full_name, p.email, p.phone]).toEqual(['Adv. Test', 'a@b.in', '+919876500001']);
    expect((await e.update_profile({ phone: '+44 7700 900123' })).phone).toBe('+447700900123');
    expect(await err(() => e.update_profile({ phone: '12345' }))).toMatchObject({
      code: 'VALIDATION', message: 'enter a valid mobile number (10 digits, or international format starting with +)',
    });
    expect((await err(() => e.update_profile({ email: 'bad' }))).code).toBe('VALIDATION');
    expect((await e.update_profile({ phone: '', email: null })).phone).toBeNull();
    expect((await e.get_profile({})).email).toBeNull();
  });
});

describe('sync, snapshot, call()', () => {
  it('bumps change_version per committed write, not on failures or reads, and notifies after commit', async () => {
    const e = env.engine;
    const seen: number[] = [];
    const off = e.onChange((v) => seen.push(v));
    const v0 = await e.get_change_version({});
    expect(v0).toBeGreaterThan(0);
    await e.get_dashboard({});
    await e.list_queue({ queue: 'all' });
    expect(await e.get_change_version({})).toBe(v0);
    await e.mark_vakalatnama_received({ p_case_id: c1 });
    expect(await e.get_change_version({})).toBe(v0 + 1);
    expect(seen).toEqual([v0 + 1]);
    await err(() => e.mark_vakalatnama_received({ p_case_id: c1 }));
    expect(await e.get_change_version({})).toBe(v0 + 1);
    await e.call('create_category', { name: 'Via call' });
    expect(seen).toEqual([v0 + 1, v0 + 2]);
    off();
    await e.create_category({ name: 'After off' });
    expect(seen.length).toBe(2);
    expect((await err(() => e.call('nope' as never, {} as never))).code).toBe('NOT_FOUND');
  });

  it('snapshotDatabase writes a consistent copy (VACUUM INTO)', async () => {
    const { join } = await import('node:path');
    const { openNodeDatabase } = await import('../drivers/node');
    const dest = join(env.dir, 'backup.sqlite');
    env.engine.snapshotDatabase(dest);
    const copy = openNodeDatabase(dest);
    expect(copy.get<{ n: number }>('SELECT count(*) AS n FROM cases')?.n).toBe(3);
    copy.close();
    expect(() => env.engine.snapshotDatabase(dest)).toThrow(/snapshot/);
  });

  it('close() makes further calls fail', async () => {
    env.engine.close();
    expect((await err(() => env.engine.get_dashboard({}))).message).toBe('Engine is closed.');
  });
});
