import { isCmsError, toCmsError } from '@cms/api';

/** User-facing message for anything thrown by @cms/api (or elsewhere). */
export function errorMessage(e: unknown): string {
  if (!e) return 'Something went wrong.';
  if (isCmsError(e)) return e.message;
  return toCmsError(e).message;
}

/** First message per field from a CmsError VALIDATION fieldErrors map. */
export function fieldErrorMap(e: unknown): Record<string, string> {
  if (!isCmsError(e) || !e.fieldErrors) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(e.fieldErrors)) if (v[0]) out[k] = v[0];
  return out;
}
