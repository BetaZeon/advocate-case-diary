import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type TestEnv, addCompany, err, makeEnv, newCase } from './helpers';

let env: TestEnv;
let active: string;
let other: string;
let dormant: string;
const base = { appointment_date: '2026-01-01', case_title: 'Title', claimant_name: 'Ram' };

beforeEach(async () => {
  env = makeEnv();
  active = await addCompany(env.engine, 'Active Co');
  other = await addCompany(env.engine, 'Other Co');
  dormant = await addCompany(env.engine, 'Dormant Co', 'inactive');
});
afterEach(() => env.cleanup());

const create = (p: Record<string, unknown>, reg = false, dup = false) =>
  env.engine.create_case({ p_case: p, p_needs_registration: reg, p_allow_duplicate: dup });

describe('create_case validation', () => {
  it('rejects missing / invalid fields with the SQL messages', async () => {
    expect(await err(() => create({ appointment_date: '2026-01-01', case_title: 'Title', claimant_name: 'Ram' }))).toMatchObject({
      code: 'VALIDATION',
      message: 'company_id is required',
    });
    expect((await err(() => create({ company_id: active, case_title: 'Title', claimant_name: 'Ram' }))).message).toBe('appointment_date is required');
    expect((await err(() => create({ ...base, company_id: active, case_title: '   ' }))).message).toBe('case_title is required');
    expect((await err(() => create({ company_id: active, appointment_date: '2026-01-01', case_title: 'Title' }))).message).toBe('claimant_name is required');
    expect((await err(() => create({ ...base, company_id: active, appointment_date: '2026-02-30' }))).message).toBe('appointment_date has an invalid value');
    expect((await err(() => create({ ...base, company_id: active, claim_amount: -5 }))).message).toMatch(/^claim_amount/);
    expect((await err(() => create({ ...base, company_id: active, case_title: 'ab' }))).message).toBe('case_title must be at least 3 characters');
    expect((await err(() => create({ ...base, company_id: active, vehicle_reg_no: 'X'.repeat(21) }))).message).toBe(
      'vehicle_reg_no must be at most 20 characters',
    );
    expect((await err(() => create({ ...base, company_id: active, case_number: { a: 1 } }))).message).toBe('case_number has an invalid type');
    expect((await err(() => env.engine.create_case({ p_case: null as never, p_needs_registration: false, p_allow_duplicate: false }))).message).toBe(
      'p_case must be a JSON object',
    );
  });

  it('rejects inactive and unknown companies', async () => {
    const e1 = await err(() => create({ ...base, company_id: dormant }));
    expect(e1.code).toBe('COMPANY_INACTIVE');
    expect(e1.message).toBe('company "Dormant Co" is inactive');
    expect((await err(() => create({ ...base, company_id: '00000000-0000-4000-8000-000000000000' }))).code).toBe('NOT_FOUND');
  });
});

describe('create_case happy path', () => {
  it('stores normalised values, tracking rows, activity, notification and queues', async () => {
    const r = await create({
      company_id: active, appointment_ref_no: ' REF/001 ', appointment_date: '2026-03-01', case_title: 'Ram Kumar vs. Shyam',
      claimant_name: 'Ram Kumar', claim_number: 'CLM-77', vehicle_reg_no: 'up32 ab 1234', claim_amount: 150000,
      lifecycle: 'closed', owner_id: '00000000-0000-0000-0000-000000000000',
    });
    expect(r.status).toBe('created');
    if (r.status !== 'created') return;
    expect(r.case_code).toMatch(/^CMS-2026-\d{5}$/);
    expect(r.case_code).toBe('CMS-2026-00001');
    const c = await env.engine.get_case({ id: r.case_id });
    expect(c).toMatchObject({ lifecycle: 'allocated', appointment_ref_no: 'REF/001', vehicle_reg_no: 'UP32AB1234', claim_amount: 150000 });
    expect(c.owner_id).toBe('00000000-0000-4000-8000-000000000001');
    expect(c.company.name).toBe('Active Co');
    expect([c.vakalatnama.status, c.jawabdawa.stage, c.registration.status, c.registration.sent_at]).toEqual([
      'pending_receipt', 'pending_preparation', 'not_sent', null,
    ]);
    const act = await env.engine.get_activity({ case_id: r.case_id });
    expect(act.map((a) => a.event_type)).toEqual(['case_created']);
    expect(act[0]!.description).toBe(`Case ${r.case_code} created for Active Co`);
    expect(act[0]!.metadata).toMatchObject({ case_code: r.case_code, company_name: 'Active Co', needs_registration: false, allowed_duplicate: false });
    const n = await env.engine.list_notifications({});
    expect(n.rows.map((x) => [x.type, x.title, x.body])).toEqual([['case_added', `New case added: ${r.case_code}`, 'Ram Kumar vs. Shyam (Active Co)']]);
    const inQ = async (q: Parameters<typeof env.engine.list_queue>[0]['queue']) =>
      (await env.engine.list_queue({ queue: q })).rows.some((x) => x.id === r.case_id);
    expect(await inQ('vakalatnama_pending')).toBe(true);
    expect(await inQ('jawabdawa_to_send')).toBe(true);
    expect(await inQ('jawabdawa_pending')).toBe(false);
    expect(await inQ('my_allocated')).toBe(true);
    const second = await newCase(env.engine, active);
    expect(second.code).toBe('CMS-2026-00002');
  });

  it('case codes use the IST year and a per-year counter', async () => {
    env.setNow('2026-12-31T18:45:00Z'); // 1 Jan 2027 00:15 IST
    expect((await newCase(env.engine, active)).code).toBe('CMS-2027-00001');
    env.setNow('2026-12-31T18:00:00Z'); // still 2026 in IST
    expect((await newCase(env.engine, active)).code).toBe('CMS-2026-00001');
  });
});

describe('duplicates', () => {
  it('detects ref no / claim number per company (case-insensitive, trimmed) and allows overrides', async () => {
    const c1 = await newCase(env.engine, active, { appointment_ref_no: 'REF/001', claim_number: 'CLM-77' });
    const d1 = await create({ ...base, company_id: active, appointment_ref_no: 'ref/001', case_title: 'Duplicate one' });
    expect(d1).toEqual({ status: 'duplicate', duplicates: [{ id: c1.id, case_code: c1.code, case_title: 'Case Title', match: 'appointment_ref_no' }] });
    const d2 = await create({ ...base, company_id: active, claim_number: ' clm-77' });
    expect(d2.status === 'duplicate' && d2.duplicates[0]!.match).toBe('claim_number');
    expect(env.engine.db.get<{ n: number }>('SELECT count(*) AS n FROM cases')?.n).toBe(1);
    expect((await create({ ...base, company_id: other, appointment_ref_no: 'REF/001' })).status).toBe('created');
    expect((await create({ ...base, company_id: active, appointment_ref_no: 'REF/001' }, false, true)).status).toBe('created');
    expect(env.engine.db.get<{ n: number }>('SELECT count(*) AS n FROM cases')?.n).toBe(3);
  });
});

describe('registration at creation', () => {
  it('creates a registration_pending / sent case with both activities and notifications', async () => {
    const c = await newCase(env.engine, other, {}, { reg: true });
    const d = await env.engine.get_case({ id: c.id });
    expect([d.lifecycle, d.registration.status, d.registration.sent_at !== null]).toEqual(['registration_pending', 'sent', true]);
    expect((await env.engine.get_activity({ case_id: c.id })).map((a) => a.event_type).sort()).toEqual(['case_created', 'registration_sent']);
    expect((await env.engine.list_notifications({})).rows.map((n) => n.type).sort()).toEqual(['case_added', 'registration_sent']);
    expect((await env.engine.list_queue({ queue: 'registration_pending' })).total).toBe(1);
    expect((await env.engine.list_queue({ queue: 'vakalatnama_pending' })).total).toBe(0);
    expect((await env.engine.list_queue({ queue: 'jawabdawa_to_send' })).total).toBe(0);
  });
});

describe('update_case', () => {
  it('applies descriptive fields, ignores lifecycle, logs only changed fields', async () => {
    const c1 = await newCase(env.engine, active, { case_title: 'Ram Kumar vs. Shyam', claim_amount: 150000 });
    await env.engine.update_case({
      p_case_id: c1.id,
      p_patch: { case_title: 'Ram Kumar vs. Shyam Lal', district: 'Lucknow', lifecycle: 'closed', claim_amount: '150000' },
    });
    const c = await env.engine.get_case({ id: c1.id });
    expect([c.case_title, c.district, c.lifecycle]).toEqual(['Ram Kumar vs. Shyam Lal', 'Lucknow', 'allocated']);
    const upd = (await env.engine.get_activity({ case_id: c1.id })).find((a) => a.event_type === 'case_updated')!;
    expect(upd.metadata.fields).toEqual(['case_title', 'district']);
    expect((upd.metadata.changes as Record<string, { old: string }>).case_title!.old).toBe('Ram Kumar vs. Shyam');
    expect(upd.description).toBe('Case details updated: case_title, district');
    // no-op patch logs nothing
    await env.engine.update_case({ p_case_id: c1.id, p_patch: { district: ' Lucknow ' } });
    expect((await env.engine.get_activity({ case_id: c1.id })).filter((a) => a.event_type === 'case_updated').length).toBe(1);
  });

  it('rejects inactive company, clearing mandatory fields, unknown case', async () => {
    const c1 = await newCase(env.engine, active);
    expect((await err(() => env.engine.update_case({ p_case_id: c1.id, p_patch: { company_id: dormant } }))).code).toBe('COMPANY_INACTIVE');
    expect(await err(() => env.engine.update_case({ p_case_id: c1.id, p_patch: { claimant_name: '' } }))).toMatchObject({
      code: 'VALIDATION', message: 'claimant_name is required',
    });
    expect((await err(() => env.engine.update_case({ p_case_id: '00000000-0000-4000-8000-0000000000ff', p_patch: {} }))).code).toBe('NOT_FOUND');
    expect((await err(() => env.engine.update_case({ p_case_id: c1.id, p_patch: [] as never }))).message).toBe('p_patch must be a JSON object');
  });

  it('raises DUPLICATE with the matching case codes, rolls back, and honours p_allow_duplicate', async () => {
    const c1 = await newCase(env.engine, active, { appointment_ref_no: 'REF/001', claim_number: 'CLM-77' });
    const u1 = await newCase(env.engine, active, { appointment_ref_no: 'U-1', claim_number: 'UC-1' });
    const e1 = await err(() => env.engine.update_case({ p_case_id: u1.id, p_patch: { appointment_ref_no: ' ref/001 ' } }));
    expect(e1).toMatchObject({ code: 'DUPLICATE', message: c1.code, detail: c1.code });
    expect((await env.engine.get_case({ id: u1.id })).appointment_ref_no).toBe('U-1');
    expect((await err(() => env.engine.update_case({ p_case_id: u1.id, p_patch: { claim_number: 'clm-77' } }))).code).toBe('DUPLICATE');
    const v0 = await env.engine.get_change_version({});
    await env.engine.update_case({ p_case_id: u1.id, p_patch: { claim_number: 'clm-77' }, p_allow_duplicate: true });
    expect(await env.engine.get_change_version({})).toBe(v0 + 1);
    const upd = (await env.engine.get_activity({ case_id: u1.id })).find((a) => a.event_type === 'case_updated')!;
    expect(upd.metadata.allowed_duplicate).toBe(true);
    // editing other fields of an existing duplicate does not raise
    await env.engine.update_case({ p_case_id: u1.id, p_patch: { case_title: 'Edited title' } });
    // moving into a company with the same ref raises, then passes with override
    await newCase(env.engine, other, { appointment_ref_no: 'REF/001' });
    expect((await err(() => env.engine.update_case({ p_case_id: c1.id, p_patch: { company_id: other } }))).code).toBe('DUPLICATE');
    await env.engine.update_case({ p_case_id: c1.id, p_patch: { company_id: other }, p_allow_duplicate: true });
    expect((await env.engine.list_queue({ queue: 'all', search: c1.code })).rows[0]!.company_name).toBe('Other Co');
  });
});
