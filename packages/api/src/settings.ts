import { z } from 'zod';
import { settingsSchema, type AppSettings } from '@cms/shared';
import type { CmsClient } from './client';
import { parseOrThrow } from './errors';
import { call } from './internal';

export type SettingsInput = z.input<typeof settingsSchema>;

/** The advocate's reminder thresholds (engine `get_settings`; defaults when never saved). */
export async function getSettings(client: CmsClient): Promise<AppSettings> {
  return call(client, 'get_settings', {});
}

/** Validates (settingsSchema), then `update_settings`. */
export async function updateSettings(client: CmsClient, input: SettingsInput): Promise<AppSettings> {
  const parsed = parseOrThrow(settingsSchema, input);
  return call(client, 'update_settings', {
    vakalatnama_days: parsed.vakalatnama_days,
    jawabdawa_sent_days: parsed.jawabdawa_sent_days,
    registration_days: parsed.registration_days,
  });
}
