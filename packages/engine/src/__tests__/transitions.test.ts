import type { QueueKey } from '@cms/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addDays, istMidnightUtc, todayIst } from '../core/ist';
import { DAY, type TestEnv, addCompany, err, makeEnv, newCase } from './helpers';

let env: TestEnv;
let co: string;
const QUEUES: QueueKey[] = ['my_allocated', 'vakalatnama_pending', 'jawabdawa_to_send', 'jawabdawa_pending', 'registration_pending', 'archived'];

beforeEach(async () => {
  env = makeEnv();
  co = await addCompany(env.engine, 'Transition Co');
});
afterEach(() => env.cleanup());

const today = () => todayIst(env.clock.now);
const mk = async (title: string, reg = false) =>
  (await newCase(env.engine, co, { appointment_date: addDays(today(), -5), case_title: title, claimant_name: `Claimant ${title}` }, { reg })).id;

async function state(id: string): Promise<string> {
  const r = (await env.engine.list_queue({ queue: 'all', page_size: 200 })).rows.find((x) => x.id === id)!;
  return `${r.lifecycle}/${r.vakalatnama_status}/${r.jawabdawa_stage}/${r.registration_status}`;
}
async function queues(id: string): Promise<string> {
  const out: string[] = [];
  for (const q of QUEUES) if ((await env.engine.list_queue({ queue: q, page_size: 200 })).rows.some((x) => x.id === id)) out.push(q);
  return out.join(',');
}
async function queueRow(q: QueueKey, id: string) {
  return (await env.engine.list_queue({ queue: q, page_size: 200 })).rows.find((x) => x.id === id);
}
const code = async (fn: () => Promise<unknown>) => (await err(fn)).code;
const iso = (ms: number) => new Date(ms).toISOString();

describe('c1: allocated main path', () => {
  it('walks vakalatnama → jawabdawa → close → archive → restore', async () => {
    const e = env.engine;
    const c1 = await mk('Case One');
    expect(await state(c1)).toBe('allocated/pending_receipt/pending_preparation/not_sent');
    expect(await queues(c1)).toBe('my_allocated,vakalatnama_pending,jawabdawa_to_send');

    expect(await code(() => e.mark_jawabdawa_received({ p_case_id: c1 }))).toBe('INVALID_TRANSITION');
    expect(await code(() => e.mark_registration_received({ p_case_id: c1 }))).toBe('INVALID_TRANSITION');
    expect(await code(() => e.transfer_to_allocated({ p_case_id: c1 }))).toBe('INVALID_TRANSITION');
    expect(await code(() => e.assign_to_other_advocate({ p_case_id: c1 }))).toBe('INVALID_TRANSITION');
    expect(await code(() => e.restore_case({ p_case_id: c1 }))).toBe('INVALID_TRANSITION');
    expect(await err(() => e.mark_vakalatnama_received({ p_case_id: c1, p_at: iso(env.clock.now.getTime() + 3 * DAY) }))).toMatchObject({
      code: 'VALIDATION', message: 'date cannot be in the future',
    });
    const guardMsg = await err(() => e.mark_jawabdawa_received({ p_case_id: c1 }));
    expect(guardMsg.message).toBe('signed jawabdawa cannot be marked received (lifecycle=allocated, jawabdawa=pending_preparation)');

    const yesterday = iso(env.clock.now.getTime() - DAY);
    await e.mark_vakalatnama_received({ p_case_id: c1, p_at: yesterday, p_courier_name: 'DTDC', p_courier_ref: 'D123', p_remarks: 'ok' });
    expect(await state(c1)).toBe('allocated/received/pending_preparation/not_sent');
    const d = await e.get_case({ id: c1 });
    expect([d.vakalatnama.courier_name, d.vakalatnama.courier_ref, d.vakalatnama.received_at, d.vakalatnama.remarks]).toEqual(['DTDC', 'D123', yesterday, 'ok']);
    expect(await queues(c1)).toBe('my_allocated,jawabdawa_to_send');
    expect(await code(() => e.mark_vakalatnama_received({ p_case_id: c1 }))).toBe('INVALID_TRANSITION');
    const vAct = (await e.get_activity({ case_id: c1 })).find((a) => a.event_type === 'vakalatnama_received')!;
    expect(vAct.description).toBe('Vakalatnama received on 28 Nov 2026 (courier: DTDC, ref D123)');

    await e.mark_jawabdawa_prepared({ p_case_id: c1 });
    expect(await state(c1)).toBe('allocated/received/prepared/not_sent');
    expect(await queues(c1)).toBe('my_allocated,jawabdawa_to_send');
    expect(await code(() => e.mark_jawabdawa_prepared({ p_case_id: c1 }))).toBe('INVALID_TRANSITION');

    await e.mark_jawabdawa_sent({ p_case_id: c1, p_courier_name: 'Blue Dart', p_courier_ref: 'BD1' });
    expect(await state(c1)).toBe('allocated/received/sent_to_company/not_sent');
    expect(await queues(c1)).toBe('my_allocated,jawabdawa_pending');
    expect((await queueRow('jawabdawa_pending', c1))!.days_pending).toBe(0);
    expect(await code(() => e.mark_jawabdawa_sent({ p_case_id: c1 }))).toBe('INVALID_TRANSITION');

    await e.mark_jawabdawa_received({ p_case_id: c1, p_courier_name: 'Blue Dart', p_courier_ref: 'BD2' });
    expect(await state(c1)).toBe('allocated/received/signed_received/not_sent');
    expect(await queues(c1)).toBe('my_allocated');
    expect(await code(() => e.mark_jawabdawa_received({ p_case_id: c1 }))).toBe('INVALID_TRANSITION');

    expect(await err(() => e.close_case({ p_case_id: c1, p_reason: null as never }))).toMatchObject({ code: 'VALIDATION', message: 'close reason is required' });
    expect((await err(() => e.close_case({ p_case_id: c1, p_reason: 'bogus' as never }))).code).toBe('VALIDATION');
    await e.close_case({ p_case_id: c1, p_reason: 'disposed', p_note: 'Award passed' });
    let c = await e.get_case({ id: c1 });
    expect([c.lifecycle, c.previous_lifecycle, c.close_reason, c.closed_at !== null, c.status_note]).toEqual(['closed', 'allocated', 'disposed', true, 'Award passed']);
    expect(await queues(c1)).toBe('archived');
    expect(await code(() => e.close_case({ p_case_id: c1, p_reason: 'settled' }))).toBe('INVALID_TRANSITION');
    expect(await code(() => e.send_for_registration({ p_case_id: c1 }))).toBe('INVALID_TRANSITION');

    await e.archive_case({ p_case_id: c1, p_reason: 'no_longer_required' });
    c = await e.get_case({ id: c1 });
    expect([c.lifecycle, c.previous_lifecycle, c.archive_reason, c.close_reason]).toEqual(['archived', 'closed', 'no_longer_required', 'disposed']);
    expect(await code(() => e.archive_case({ p_case_id: c1, p_reason: 'other' }))).toBe('INVALID_TRANSITION');

    await e.restore_case({ p_case_id: c1 });
    c = await e.get_case({ id: c1 });
    expect([c.lifecycle, c.archive_reason, c.archived_at, c.close_reason]).toEqual(['closed', null, null, 'disposed']);
    await e.restore_case({ p_case_id: c1 });
    c = await e.get_case({ id: c1 });
    expect([c.lifecycle, c.close_reason, c.closed_at, c.previous_lifecycle]).toEqual(['allocated', null, null, null]);

    const acts = await e.get_activity({ case_id: c1 });
    expect([...new Set(acts.map((a) => a.event_type))].sort()).toEqual([
      'case_archived', 'case_closed', 'case_created', 'case_restored', 'jawabdawa_prepared', 'jawabdawa_received', 'jawabdawa_sent', 'vakalatnama_received',
    ]);
    expect(acts.find((a) => a.event_type === 'case_closed')!.description).toBe('Case closed: Disposed – Award passed');
    expect(acts.find((a) => a.event_type === 'case_restored')!.description).toBe('Case restored to Allocated');
    const notes = (await e.list_notifications({ page_size: 200 })).rows.filter((n) => n.case_id === c1);
    expect([...new Set(notes.map((n) => n.type))].sort()).toEqual(['case_added', 'case_archived', 'jawabdawa_received', 'jawabdawa_sent', 'vakalatnama_received']);
    expect(acts.find((a) => a.event_type === 'jawabdawa_sent')!.metadata.courier_ref).toBe('BD1');
  });
});

describe('c2: sent straight from pending_preparation', () => {
  it('defaults prepared_at to sent_at and ages from sent_at', async () => {
    const e = env.engine;
    const c2 = await mk('Case Two');
    const at = iso(env.clock.now.getTime() - 12 * DAY);
    await e.mark_jawabdawa_sent({ p_case_id: c2, p_at: at });
    const j = (await e.get_case({ id: c2 })).jawabdawa;
    expect([j.stage, j.prepared_at === j.sent_at]).toEqual(['sent_to_company', true]);
    expect(await code(() => e.mark_jawabdawa_prepared({ p_case_id: c2 }))).toBe('INVALID_TRANSITION');
    const r = (await queueRow('jawabdawa_pending', c2))!;
    expect([r.days_pending, r.is_overdue]).toEqual([12, true]);
    expect(await queues(c2)).toBe('my_allocated,vakalatnama_pending,jawabdawa_pending');
  });
});

describe('c3: registration path', () => {
  it('send → receive → transfer → resend → assign → restore → archive → restore', async () => {
    const e = env.engine;
    const c3 = await mk('Case Three');
    await e.send_for_registration({ p_case_id: c3, p_remarks: 'sent to RO' });
    expect(await state(c3)).toBe('registration_pending/pending_receipt/pending_preparation/sent');
    expect(await queues(c3)).toBe('registration_pending');
    expect(await code(() => e.send_for_registration({ p_case_id: c3 }))).toBe('INVALID_TRANSITION');
    expect(await code(() => e.mark_vakalatnama_received({ p_case_id: c3 }))).toBe('INVALID_TRANSITION');
    expect(await code(() => e.mark_jawabdawa_sent({ p_case_id: c3 }))).toBe('INVALID_TRANSITION');
    expect(await code(() => e.close_case({ p_case_id: c3, p_reason: 'other' }))).toBe('INVALID_TRANSITION');
    expect(await code(() => e.transfer_to_allocated({ p_case_id: c3 }))).toBe('INVALID_TRANSITION');

    await e.mark_registration_received({ p_case_id: c3 });
    expect(await state(c3)).toBe('registration_pending/pending_receipt/pending_preparation/received_awaiting_decision');
    expect(await code(() => e.mark_registration_received({ p_case_id: c3 }))).toBe('INVALID_TRANSITION');

    await e.transfer_to_allocated({ p_case_id: c3, p_remarks: 'confirmed' });
    const d = await e.get_case({ id: c3 });
    expect([d.lifecycle, d.registration.status, d.registration.decided_at !== null, d.registration.decision_note]).toEqual([
      'allocated', 'transferred', true, 'confirmed',
    ]);
    expect(await queues(c3)).toBe('my_allocated,vakalatnama_pending,jawabdawa_to_send');
    expect(await code(() => e.transfer_to_allocated({ p_case_id: c3 }))).toBe('INVALID_TRANSITION');

    await e.send_for_registration({ p_case_id: c3 });
    expect((await e.get_case({ id: c3 })).registration.decided_at).toBeNull();
    await e.mark_registration_received({ p_case_id: c3 });
    expect(await err(() => e.assign_to_other_advocate({ p_case_id: c3 }))).toMatchObject({
      code: 'VALIDATION', message: 'a reason is required when the case is assigned to another advocate',
    });
    expect((await err(() => e.assign_to_other_advocate({ p_case_id: c3, p_reason: '   ' }))).code).toBe('VALIDATION');
    expect((await err(() => e.assign_to_other_advocate({ p_case_id: c3, p_reason: 'ab' }))).code).toBe('VALIDATION');
    await e.assign_to_other_advocate({ p_case_id: c3, p_reason: 'Regional panel' });
    const a = await e.get_case({ id: c3 });
    expect([a.lifecycle, a.previous_lifecycle, a.archive_reason, a.registration.status, a.status_note]).toEqual([
      'archived', 'registration_pending', 'assigned_to_other_advocate', 'assigned_to_other', 'Regional panel',
    ]);
    expect(await queues(c3)).toBe('archived');
    expect(await code(() => e.assign_to_other_advocate({ p_case_id: c3, p_reason: 'again' }))).toBe('INVALID_TRANSITION');

    await e.restore_case({ p_case_id: c3 });
    expect(await state(c3)).toBe('registration_pending/pending_receipt/pending_preparation/received_awaiting_decision');
    await e.archive_case({ p_case_id: c3, p_reason: 'other', p_note: 'on hold' });
    await e.restore_case({ p_case_id: c3 });
    expect(await state(c3)).toBe('registration_pending/pending_receipt/pending_preparation/received_awaiting_decision');

    const notes = (await e.list_notifications({ page_size: 200 })).rows.filter((n) => n.case_id === c3);
    expect([...new Set(notes.map((n) => n.type))].sort()).toEqual(['case_added', 'case_archived', 'registration_received', 'registration_sent', 'transferred_to_allocated']);
    const acts = await e.get_activity({ case_id: c3 });
    expect([...new Set(acts.map((x) => x.event_type))].sort()).toEqual([
      'assigned_to_other_advocate', 'case_archived', 'case_created', 'case_restored', 'registration_received', 'registration_sent', 'transferred_to_allocated',
    ]);
    expect(acts.find((x) => x.event_type === 'assigned_to_other_advocate')!.description).toBe('Assigned to another advocate; case archived – Regional panel');
  });
});

describe('c4: archive from allocated', () => {
  it('requires a reason and restores to allocated with the note', async () => {
    const e = env.engine;
    const c4 = await mk('Case Four');
    expect(await err(() => e.archive_case({ p_case_id: c4, p_reason: null as never }))).toMatchObject({ code: 'VALIDATION', message: 'archive reason is required' });
    await e.archive_case({ p_case_id: c4, p_reason: 'no_longer_required', p_note: 'dropped' });
    expect(await queues(c4)).toBe('archived');
    expect((await e.get_activity({ case_id: c4 }))[0]!.description).toBe('Case archived: No longer required – dropped');
    expect(await code(() => e.mark_vakalatnama_received({ p_case_id: c4 }))).toBe('INVALID_TRANSITION');
    await e.restore_case({ p_case_id: c4, p_note: 'revived' });
    const c = await e.get_case({ id: c4 });
    expect([c.lifecycle, c.archive_reason, c.archived_at, c.status_note]).toEqual(['allocated', null, null, 'revived']);
  });

  it('unknown case ids are NOT_FOUND', async () => {
    expect(await err(() => env.engine.mark_vakalatnama_received({ p_case_id: '00000000-0000-4000-8000-0000000000aa' }))).toMatchObject({
      code: 'NOT_FOUND', message: 'case 00000000-0000-4000-8000-0000000000aa',
    });
    expect((await err(() => env.engine.archive_case({ p_case_id: 'not-a-uuid', p_reason: 'other' }))).code).toBe('NOT_FOUND');
  });
});

describe('c5/c6: ageing restarts at the transfer decision; IST days', () => {
  it('transferred case starts at 0 days; never-registered case ages from appointment_date', async () => {
    const e = env.engine;
    const c5 = (await newCase(e, co, { appointment_date: addDays(today(), -40), case_title: 'Case Five', claimant_name: 'Claimant Five' }, { reg: true })).id;
    e.db.run(`UPDATE registration_tracking SET sent_at = ? WHERE case_id = ?`, [iso(env.clock.now.getTime() - 40 * DAY), c5]);
    expect((await queueRow('registration_pending', c5))!.days_pending).toBe(40);
    expect((await queueRow('registration_pending', c5))!.is_overdue).toBe(true);
    await e.mark_registration_received({ p_case_id: c5 });
    await e.transfer_to_allocated({ p_case_id: c5 });
    for (const q of ['vakalatnama_pending', 'jawabdawa_to_send'] as const) {
      const r = (await queueRow(q, c5))!;
      expect([r.days_pending, r.is_overdue]).toEqual([0, false]);
    }
    expect((await e.get_dashboard({})).overdue.some((o) => o.id === c5)).toBe(false);
    expect((await e.get_report({ p_report: 'ageing' })).rows.some((r) => r.case_title === 'Case Five')).toBe(false);

    const c6 = (await newCase(e, co, { appointment_date: addDays(today(), -40), case_title: 'Case Six', claimant_name: 'Claimant Six' })).id;
    const r6 = (await queueRow('vakalatnama_pending', c6))!;
    expect([r6.days_pending, r6.is_overdue]).toEqual([40, true]);

    // sent at 01:00 IST three IST days ago = 19:30 UTC the previous UTC day → exactly 3 days
    const sent = new Date(new Date(istMidnightUtc(addDays(today(), -3))).getTime() + 3600_000).toISOString();
    await e.mark_jawabdawa_sent({ p_case_id: c6, p_at: sent });
    expect((await queueRow('jawabdawa_pending', c6))!.days_pending).toBe(3);
    // advancing past IST midnight (not UTC midnight) adds a day
    env.setNow(istMidnightUtc(addDays(today(), 1)));
    expect((await queueRow('jawabdawa_pending', c6))!.days_pending).toBe(4);
  });
});
