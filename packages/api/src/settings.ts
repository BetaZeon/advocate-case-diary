import { z } from 'zod';
import { DEFAULT_REMINDER_THRESHOLDS, settingsSchema, type AppSettings } from '@cms/shared';
import type { CmsClient } from './client';
import { CmsError, parseOrThrow } from './errors';
import { db, requireUserId, run } from './internal';

export type SettingsInput = z.input<typeof settingsSchema>;

/** The advocate's reminder thresholds; falls back to DEFAULT_REMINDER_THRESHOLDS when no row exists yet. */
export async function getSettings(client: CmsClient): Promise<AppSettings> {
  const owner_id = await requireUserId(client);
  const { data } = await run<AppSettings | null>(db(client).from('app_settings').select('*').eq('owner_id', owner_id).maybeSingle());
  return data ?? { owner_id, ...DEFAULT_REMINDER_THRESHOLDS, updated_at: new Date(0).toISOString() };
}

/** Updates the advocate's row (created by the DB at sign-up; clients have UPDATE-only grants on the threshold columns). */
export async function updateSettings(client: CmsClient, input: SettingsInput): Promise<AppSettings> {
  const parsed = parseOrThrow(settingsSchema, input);
  const owner_id = await requireUserId(client);
  const { data } = await run<AppSettings | null>(
    db(client).from('app_settings').update(parsed).eq('owner_id', owner_id).select('*').maybeSingle(),
  );
  if (!data) throw new CmsError('NOT_FOUND', 'Settings row not found for this account.');
  return data;
}
