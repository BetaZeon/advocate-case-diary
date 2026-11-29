/** Notifications, settings and profile. */
import { LOCAL_OWNER_ID, settingsSchema, type AppNotification, type AppSettings, type EngineArgs, type EngineResult, type Profile } from '@cms/shared';
import { z } from 'zod';
import type { Ctx } from './context';
import { clean, fail, paged, pageRange, parseOrThrow, parseUuid } from './util';

// ------------------------------------------------------------------ notifications

export function listNotifications(ctx: Ctx, args: EngineArgs<'list_notifications'>): EngineResult<'list_notifications'> {
  const { offset, page, pageSize } = pageRange(args?.page, args?.page_size, 20);
  const where = args?.unread_only ? 'WHERE read_at IS NULL' : '';
  const total = ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM notifications ${where}`)?.n ?? 0;
  const rows = ctx.db.all<AppNotification>(`SELECT * FROM notifications ${where} ORDER BY created_at DESC, id LIMIT ? OFFSET ?`, [
    pageSize,
    offset,
  ]);
  return paged(rows, total, page, pageSize);
}

export function unreadNotificationCount(ctx: Ctx): number {
  return ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM notifications WHERE read_at IS NULL`)?.n ?? 0;
}

export function markNotificationRead(ctx: Ctx, args: EngineArgs<'mark_notification_read'>): null {
  return ctx.write(() => {
    const id = parseUuid(args?.p_id);
    const n = id ? ctx.db.run(`UPDATE notifications SET read_at = coalesce(read_at, ?) WHERE id = ?`, [ctx.nowIso(), id]).changes : 0;
    if (n === 0) fail('NOT_FOUND', `notification ${args?.p_id === null || args?.p_id === undefined ? 'null' : String(args.p_id)}`);
    return null;
  });
}

export function markAllNotificationsRead(ctx: Ctx): number {
  return ctx.write(() => ctx.db.run(`UPDATE notifications SET read_at = ? WHERE read_at IS NULL`, [ctx.nowIso()]).changes);
}

// ------------------------------------------------------------------ settings

export function getSettings(ctx: Ctx): AppSettings {
  const s = ctx.db.get<AppSettings>(`SELECT * FROM app_settings WHERE owner_id = ?`, [LOCAL_OWNER_ID]);
  if (!s) fail('NOT_FOUND', 'Settings row not found for this account.');
  return s;
}

export function updateSettings(ctx: Ctx, args: EngineArgs<'update_settings'>): AppSettings {
  const v = parseOrThrow(settingsSchema, args);
  return ctx.write(() => {
    const n = ctx.db.run(
      `UPDATE app_settings SET vakalatnama_days = ?, jawabdawa_sent_days = ?, registration_days = ?, updated_at = ? WHERE owner_id = ?`,
      [v.vakalatnama_days, v.jawabdawa_sent_days, v.registration_days, ctx.nowIso(), LOCAL_OWNER_ID],
    ).changes;
    if (n === 0) fail('NOT_FOUND', 'Settings row not found for this account.');
    return getSettings(ctx);
  });
}

// ------------------------------------------------------------------ profile

export function getProfile(ctx: Ctx): Profile {
  const p = ctx.db.get<Profile>(`SELECT * FROM profiles WHERE id = ?`, [LOCAL_OWNER_ID]);
  if (!p) fail('NOT_FOUND', 'profile');
  return p;
}

/** private.normalize_phone */
function normalizePhone(p: string): string | null {
  let v = p.replace(/[\s\-().]/g, '');
  if (v === '') return null;
  if (/^00[1-9]/.test(v)) v = `+${v.slice(2)}`;
  if (/^0[1-9][0-9]{9}$/.test(v)) v = v.slice(1);
  if (/^[0-9]{10}$/.test(v)) v = `+91${v}`;
  else if (/^91[0-9]{10}$/.test(v)) v = `+${v}`;
  else if (/^[1-9][0-9]{7,14}$/.test(v)) v = `+${v}`;
  return /^\+[1-9][0-9]{7,14}$/.test(v) ? v : null;
}

/** set_profile_phone input rules (migration 014). */
export function profilePhone(p: string | null | undefined): string | null {
  if (clean(p) === null) return null;
  const raw = (p as string).replace(/[\s\-().]/g, '');
  const v = !/^(\+|00)/.test(raw) && !/^(0?[0-9]{10}|91[0-9]{10})$/.test(raw) ? null : normalizePhone(raw);
  if (v === null) fail('VALIDATION', 'enter a valid mobile number (10 digits, or international format starting with +)');
  return v;
}

const emailSchema = z.object({ email: z.string().trim().email('Enter a valid email address') });
const nameSchema = z.object({ full_name: z.string().trim().max(200) });

export function updateProfile(ctx: Ctx, args: EngineArgs<'update_profile'>): Profile {
  const a = args ?? {};
  const set: Record<string, string | null> = {};
  if ('full_name' in a && a.full_name !== undefined) {
    set.full_name = a.full_name === null ? null : clean(parseOrThrow(nameSchema, { full_name: a.full_name }).full_name);
  }
  if ('email' in a && a.email !== undefined) {
    set.email = clean(a.email) === null ? null : parseOrThrow(emailSchema, { email: a.email }).email;
  }
  if ('phone' in a && a.phone !== undefined) set.phone = profilePhone(a.phone);
  const keys = Object.keys(set);
  if (keys.length === 0) return getProfile(ctx);
  return ctx.write(() => {
    ctx.db.run(`UPDATE profiles SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...keys.map((k) => set[k] ?? null), LOCAL_OWNER_ID]);
    return getProfile(ctx);
  });
}
