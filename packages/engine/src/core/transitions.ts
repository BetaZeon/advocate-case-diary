/** Port of the transition RPCs (migrations 005 + 016): guards, effects, activity and notifications. */
import {
  ARCHIVE_REASON,
  CLOSE_REASON,
  LABELS,
  assignOtherSchema,
  closeCaseSchema,
  courierActionSchema,
  simpleActionSchema,
  type CaseLifecycle,
  type EngineArgs,
  type JawabdawaStage,
  type RegistrationStatus,
  type VakalatnamaStatus,
} from '@cms/shared';
import { z } from 'zod';
import { type Ctx, logActivity, notify } from './context';
import { formatIstDate } from './ist';
import { clean, fail, parseOrThrow, parseUuid } from './util';

interface CaseState {
  id: string;
  owner_id: string;
  case_code: string;
  case_title: string;
  lifecycle: CaseLifecycle;
  previous_lifecycle: CaseLifecycle | null;
  vakalatnama_status: VakalatnamaStatus;
  jawabdawa_stage: JawabdawaStage;
  registration_status: RegistrationStatus;
}

/** private.lock_case */
export function lockCase(ctx: Ctx, caseId: unknown): CaseState {
  const id = parseUuid(caseId);
  const s = id
    ? ctx.db.get<CaseState>(
        `SELECT c.id, c.owner_id, c.case_code, c.case_title, c.lifecycle, c.previous_lifecycle,
                v.status AS vakalatnama_status, j.stage AS jawabdawa_stage, r.status AS registration_status
           FROM cases c
           JOIN vakalatnama_tracking v ON v.case_id = c.id
           JOIN jawabdawa_tracking j ON j.case_id = c.id
           JOIN registration_tracking r ON r.case_id = c.id
          WHERE c.id = ?`,
        [id],
      )
    : undefined;
  if (!s) fail('NOT_FOUND', `case ${caseId === null || caseId === undefined ? 'null' : String(caseId)}`);
  return s;
}

/** private.check_at: null → now(); more than 1 day in the future → VALIDATION. */
function checkAt(ctx: Ctx, at: string | undefined | null): string {
  if (at === null || at === undefined) return ctx.nowIso();
  const t = new Date(at).getTime();
  if (Number.isNaN(t)) fail('VALIDATION', 'invalid date');
  if (t > ctx.now().getTime() + 86_400_000) fail('VALIDATION', 'date cannot be in the future');
  return new Date(t).toISOString();
}

const remarksOnly = simpleActionSchema.pick({ remarks: true });
const noteOnly = closeCaseSchema.pick({ note: true });

/** concat_ws(' ', base, '(courier: ' || name || coalesce(', ref ' || ref, '') || ')') */
function withCourier(base: string, name: string | null, ref: string | null): string {
  return name === null ? base : `${base} (courier: ${name}${ref !== null ? `, ref ${ref}` : ''})`;
}

/** concat_ws(' – ', a, b) */
function dash(a: string, b: string | null): string {
  return b === null ? a : `${a} – ${b}`;
}

function touch(ctx: Ctx, table: 'cases' | 'vakalatnama_tracking' | 'jawabdawa_tracking' | 'registration_tracking', set: Record<string, string | null>, id: string): void {
  const keys = Object.keys(set);
  const where = table === 'cases' ? 'id' : 'case_id';
  ctx.db.run(`UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')}${keys.length ? ', ' : ''}updated_at = ? WHERE ${where} = ?`, [
    ...keys.map((k) => set[k] ?? null),
    ctx.nowIso(),
    id,
  ]);
}

function coalesceRemarks(ctx: Ctx, table: string, id: string, remarks: string | null): string | null {
  if (remarks !== null) return remarks;
  return ctx.db.get<{ remarks: string | null }>(`SELECT remarks FROM ${table} WHERE case_id = ?`, [id])?.remarks ?? null;
}

function courierArgs(a: { p_at?: string; p_courier_name?: string | null; p_courier_ref?: string | null; p_remarks?: string | null }) {
  const v = parseOrThrow(courierActionSchema, {
    at: a.p_at ?? undefined,
    courier_name: a.p_courier_name ?? undefined,
    courier_ref: a.p_courier_ref ?? undefined,
    remarks: a.p_remarks ?? undefined,
  });
  return { at: v.at, name: clean(v.courier_name), ref: clean(v.courier_ref), remarks: clean(v.remarks) };
}

function simpleArgs(a: { p_at?: string; p_remarks?: string | null }) {
  const v = parseOrThrow(simpleActionSchema, { at: a.p_at ?? undefined, remarks: a.p_remarks ?? undefined });
  return { at: v.at, remarks: clean(v.remarks) };
}

function guardFail(msg: string): never {
  fail('INVALID_TRANSITION', msg);
}

// ------------------------------------------------------------------ actions

export function markVakalatnamaReceived(ctx: Ctx, args: EngineArgs<'mark_vakalatnama_received'>): null {
  return ctx.write(() => {
    const s = lockCase(ctx, args?.p_case_id);
    const a = courierArgs(args);
    const at = checkAt(ctx, a.at);
    if (!(s.lifecycle === 'allocated' && s.vakalatnama_status === 'pending_receipt'))
      guardFail(`vakalatnama cannot be marked received (lifecycle=${s.lifecycle}, vakalatnama=${s.vakalatnama_status})`);
    touch(ctx, 'vakalatnama_tracking', {
      status: 'received',
      received_at: at,
      courier_name: a.name,
      courier_ref: a.ref,
      remarks: coalesceRemarks(ctx, 'vakalatnama_tracking', s.id, a.remarks),
    }, s.id);
    logActivity(ctx, s.owner_id, s.id, 'vakalatnama_received', withCourier(`Vakalatnama received on ${formatIstDate(at)}`, a.name, a.ref), {
      at, courier_name: a.name, courier_ref: a.ref, remarks: a.remarks, from: 'pending_receipt', to: 'received',
    });
    notify(ctx, s.owner_id, s.id, 'vakalatnama_received', `Vakalatnama received: ${s.case_code}`, s.case_title);
    return null;
  });
}

export function markJawabdawaPrepared(ctx: Ctx, args: EngineArgs<'mark_jawabdawa_prepared'>): null {
  return ctx.write(() => {
    const s = lockCase(ctx, args?.p_case_id);
    const a = simpleArgs(args);
    const at = checkAt(ctx, a.at);
    if (!(s.lifecycle === 'allocated' && s.jawabdawa_stage === 'pending_preparation'))
      guardFail(`jawabdawa cannot be marked prepared (lifecycle=${s.lifecycle}, jawabdawa=${s.jawabdawa_stage})`);
    touch(ctx, 'jawabdawa_tracking', { stage: 'prepared', prepared_at: at, remarks: coalesceRemarks(ctx, 'jawabdawa_tracking', s.id, a.remarks) }, s.id);
    logActivity(ctx, s.owner_id, s.id, 'jawabdawa_prepared', `Jawabdawa prepared on ${formatIstDate(at)}`, {
      at, remarks: a.remarks, from: s.jawabdawa_stage, to: 'prepared',
    });
    return null;
  });
}

export function markJawabdawaSent(ctx: Ctx, args: EngineArgs<'mark_jawabdawa_sent'>): null {
  return ctx.write(() => {
    const s = lockCase(ctx, args?.p_case_id);
    const a = courierArgs(args);
    const at = checkAt(ctx, a.at);
    if (!(s.lifecycle === 'allocated' && (s.jawabdawa_stage === 'pending_preparation' || s.jawabdawa_stage === 'prepared')))
      guardFail(`jawabdawa cannot be marked sent (lifecycle=${s.lifecycle}, jawabdawa=${s.jawabdawa_stage})`);
    const prev = ctx.db.get<{ prepared_at: string | null }>(`SELECT prepared_at FROM jawabdawa_tracking WHERE case_id = ?`, [s.id]);
    touch(ctx, 'jawabdawa_tracking', {
      stage: 'sent_to_company',
      sent_at: at,
      prepared_at: prev?.prepared_at ?? at,
      sent_courier_name: a.name,
      sent_courier_ref: a.ref,
      remarks: coalesceRemarks(ctx, 'jawabdawa_tracking', s.id, a.remarks),
    }, s.id);
    logActivity(ctx, s.owner_id, s.id, 'jawabdawa_sent', withCourier(`Jawabdawa sent to company on ${formatIstDate(at)}`, a.name, a.ref), {
      at, courier_name: a.name, courier_ref: a.ref, remarks: a.remarks, from: s.jawabdawa_stage, to: 'sent_to_company',
    });
    notify(ctx, s.owner_id, s.id, 'jawabdawa_sent', `Jawabdawa sent to company: ${s.case_code}`, s.case_title);
    return null;
  });
}

export function markJawabdawaReceived(ctx: Ctx, args: EngineArgs<'mark_jawabdawa_received'>): null {
  return ctx.write(() => {
    const s = lockCase(ctx, args?.p_case_id);
    const a = courierArgs(args);
    const at = checkAt(ctx, a.at);
    if (!(s.lifecycle === 'allocated' && s.jawabdawa_stage === 'sent_to_company'))
      guardFail(`signed jawabdawa cannot be marked received (lifecycle=${s.lifecycle}, jawabdawa=${s.jawabdawa_stage})`);
    touch(ctx, 'jawabdawa_tracking', {
      stage: 'signed_received',
      received_at: at,
      received_courier_name: a.name,
      received_courier_ref: a.ref,
      remarks: coalesceRemarks(ctx, 'jawabdawa_tracking', s.id, a.remarks),
    }, s.id);
    logActivity(ctx, s.owner_id, s.id, 'jawabdawa_received', withCourier(`Signed jawabdawa received on ${formatIstDate(at)}`, a.name, a.ref), {
      at, courier_name: a.name, courier_ref: a.ref, remarks: a.remarks, from: 'sent_to_company', to: 'signed_received',
    });
    notify(ctx, s.owner_id, s.id, 'jawabdawa_received', `Signed jawabdawa received: ${s.case_code}`, s.case_title);
    return null;
  });
}

export function sendForRegistration(ctx: Ctx, args: EngineArgs<'send_for_registration'>): null {
  return ctx.write(() => {
    const s = lockCase(ctx, args?.p_case_id);
    const a = simpleArgs(args);
    const at = checkAt(ctx, a.at);
    if (!(s.lifecycle === 'allocated' && (s.registration_status === 'not_sent' || s.registration_status === 'transferred')))
      guardFail(`case cannot be sent for registration (lifecycle=${s.lifecycle}, registration=${s.registration_status})`);
    touch(ctx, 'cases', { lifecycle: 'registration_pending' }, s.id);
    touch(ctx, 'registration_tracking', {
      status: 'sent',
      sent_at: at,
      received_at: null,
      decided_at: null,
      decision_note: null,
      remarks: coalesceRemarks(ctx, 'registration_tracking', s.id, a.remarks),
    }, s.id);
    logActivity(ctx, s.owner_id, s.id, 'registration_sent', `Sent for registration on ${formatIstDate(at)}`, {
      at, remarks: a.remarks, from_lifecycle: s.lifecycle, to_lifecycle: 'registration_pending', from: s.registration_status, to: 'sent',
    });
    notify(ctx, s.owner_id, s.id, 'registration_sent', `Sent for registration: ${s.case_code}`, s.case_title);
    return null;
  });
}

export function markRegistrationReceived(ctx: Ctx, args: EngineArgs<'mark_registration_received'>): null {
  return ctx.write(() => {
    const s = lockCase(ctx, args?.p_case_id);
    const a = simpleArgs(args);
    const at = checkAt(ctx, a.at);
    if (!(s.lifecycle === 'registration_pending' && s.registration_status === 'sent'))
      guardFail(`registered case cannot be marked received (lifecycle=${s.lifecycle}, registration=${s.registration_status})`);
    touch(ctx, 'registration_tracking', {
      status: 'received_awaiting_decision',
      received_at: at,
      remarks: coalesceRemarks(ctx, 'registration_tracking', s.id, a.remarks),
    }, s.id);
    logActivity(ctx, s.owner_id, s.id, 'registration_received', `Registered case received on ${formatIstDate(at)} – decision pending`, {
      at, remarks: a.remarks, from: 'sent', to: 'received_awaiting_decision',
    });
    notify(ctx, s.owner_id, s.id, 'registration_received', `Registered case received: ${s.case_code}`, s.case_title);
    return null;
  });
}

export function transferToAllocated(ctx: Ctx, args: EngineArgs<'transfer_to_allocated'>): null {
  return ctx.write(() => {
    const s = lockCase(ctx, args?.p_case_id);
    const remarks = clean(parseOrThrow(remarksOnly, { remarks: args.p_remarks ?? undefined }).remarks);
    if (!(s.lifecycle === 'registration_pending' && s.registration_status === 'received_awaiting_decision'))
      guardFail(`case cannot be transferred to allocated (lifecycle=${s.lifecycle}, registration=${s.registration_status})`);
    const now = ctx.nowIso();
    touch(ctx, 'cases', { lifecycle: 'allocated' }, s.id);
    touch(ctx, 'registration_tracking', { status: 'transferred', decided_at: now, decision_note: remarks }, s.id);
    logActivity(ctx, s.owner_id, s.id, 'transferred_to_allocated', 'Transferred to My Allocated Cases', {
      at: now, remarks, from_lifecycle: 'registration_pending', to_lifecycle: 'allocated', from: 'received_awaiting_decision', to: 'transferred',
    });
    notify(ctx, s.owner_id, s.id, 'transferred_to_allocated', `Transferred to allocated cases: ${s.case_code}`, s.case_title);
    return null;
  });
}

export function assignToOtherAdvocate(ctx: Ctx, args: EngineArgs<'assign_to_other_advocate'>): null {
  return ctx.write(() => {
    const s = lockCase(ctx, args?.p_case_id);
    if (!(s.lifecycle === 'registration_pending' && s.registration_status === 'received_awaiting_decision'))
      guardFail(`case cannot be assigned to another advocate (lifecycle=${s.lifecycle}, registration=${s.registration_status})`);
    if (clean(args.p_reason) === null) fail('VALIDATION', 'a reason is required when the case is assigned to another advocate');
    const reason = parseOrThrow(assignOtherSchema, { reason: args.p_reason }).reason;
    const now = ctx.nowIso();
    touch(ctx, 'cases', {
      lifecycle: 'archived',
      previous_lifecycle: 'registration_pending',
      archive_reason: 'assigned_to_other_advocate',
      archived_at: now,
      status_note: reason,
    }, s.id);
    touch(ctx, 'registration_tracking', { status: 'assigned_to_other', decided_at: now, decision_note: reason }, s.id);
    logActivity(ctx, s.owner_id, s.id, 'assigned_to_other_advocate', dash('Assigned to another advocate; case archived', reason), {
      at: now, reason, from_lifecycle: 'registration_pending', to_lifecycle: 'archived', from: 'received_awaiting_decision', to: 'assigned_to_other',
    });
    notify(ctx, s.owner_id, s.id, 'case_archived', `Case archived (assigned to another advocate): ${s.case_code}`, s.case_title);
    return null;
  });
}

const noteSchema = z.object({ note: noteOnly.shape.note });

export function archiveCase(ctx: Ctx, args: EngineArgs<'archive_case'>): null {
  return ctx.write(() => {
    const s = lockCase(ctx, args?.p_case_id);
    if (args.p_reason === null || args.p_reason === undefined) fail('VALIDATION', 'archive reason is required');
    if (!(ARCHIVE_REASON as readonly string[]).includes(args.p_reason)) fail('VALIDATION', `invalid archive reason ${String(args.p_reason)}`);
    const note = clean(parseOrThrow(noteSchema, { note: args.p_note ?? undefined }).note);
    if (!(s.lifecycle === 'allocated' || s.lifecycle === 'registration_pending' || s.lifecycle === 'closed'))
      guardFail(`case cannot be archived (lifecycle=${s.lifecycle})`);
    const now = ctx.nowIso();
    touch(ctx, 'cases', {
      previous_lifecycle: s.lifecycle,
      lifecycle: 'archived',
      archive_reason: args.p_reason,
      archived_at: now,
      status_note: note,
    }, s.id);
    logActivity(ctx, s.owner_id, s.id, 'case_archived', dash(`Case archived: ${LABELS.archiveReason[args.p_reason]}`, note), {
      at: now, reason: args.p_reason, note, from_lifecycle: s.lifecycle, to_lifecycle: 'archived',
    });
    notify(ctx, s.owner_id, s.id, 'case_archived', `Case archived: ${s.case_code}`, s.case_title);
    return null;
  });
}

export function closeCase(ctx: Ctx, args: EngineArgs<'close_case'>): null {
  return ctx.write(() => {
    const s = lockCase(ctx, args?.p_case_id);
    if (args.p_reason === null || args.p_reason === undefined) fail('VALIDATION', 'close reason is required');
    if (!(CLOSE_REASON as readonly string[]).includes(args.p_reason)) fail('VALIDATION', `invalid close reason ${String(args.p_reason)}`);
    const note = clean(parseOrThrow(noteSchema, { note: args.p_note ?? undefined }).note);
    if (s.lifecycle !== 'allocated') guardFail(`case cannot be closed (lifecycle=${s.lifecycle})`);
    const now = ctx.nowIso();
    touch(ctx, 'cases', {
      previous_lifecycle: s.lifecycle,
      lifecycle: 'closed',
      close_reason: args.p_reason,
      closed_at: now,
      status_note: note,
    }, s.id);
    logActivity(ctx, s.owner_id, s.id, 'case_closed', dash(`Case closed: ${LABELS.closeReason[args.p_reason]}`, note), {
      at: now, reason: args.p_reason, note, from_lifecycle: s.lifecycle, to_lifecycle: 'closed',
    });
    return null;
  });
}

export function restoreCase(ctx: Ctx, args: EngineArgs<'restore_case'>): null {
  return ctx.write(() => {
    const s = lockCase(ctx, args?.p_case_id);
    const note = clean(parseOrThrow(noteSchema, { note: args.p_note ?? undefined }).note);
    if (!(s.lifecycle === 'archived' || s.lifecycle === 'closed')) guardFail(`case cannot be restored (lifecycle=${s.lifecycle})`);
    let target: CaseLifecycle;
    if (s.registration_status === 'assigned_to_other') {
      target = 'registration_pending';
      touch(ctx, 'registration_tracking', { status: 'received_awaiting_decision', decided_at: null, decision_note: null }, s.id);
    } else {
      target = s.previous_lifecycle ?? 'allocated';
    }
    const cur = ctx.db.get<{ close_reason: string | null; closed_at: string | null }>(`SELECT close_reason, closed_at FROM cases WHERE id = ?`, [s.id])!;
    touch(ctx, 'cases', {
      lifecycle: target,
      previous_lifecycle: null,
      archive_reason: null,
      archived_at: null,
      close_reason: target === 'closed' ? cur.close_reason : null,
      closed_at: target === 'closed' ? cur.closed_at : null,
      status_note: note,
    }, s.id);
    logActivity(ctx, s.owner_id, s.id, 'case_restored', dash(`Case restored to ${LABELS.lifecycle[target]}`, note), {
      at: ctx.nowIso(), note, from_lifecycle: s.lifecycle, to_lifecycle: target,
    });
    return null;
  });
}
