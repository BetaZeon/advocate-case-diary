import type { CmsError } from '@cms/api';

/** Plain words for every way unlocking a remembered laptop with the app PIN can fail. */
export function unlockErrorText(e: Pick<CmsError, 'code' | 'message'> & Partial<Pick<CmsError, 'detail' | 'retryAfterSeconds'>>): string {
  if (e.code === 'NETWORK') {
    return 'Cannot reach your phone. Check that the web portal is running on the phone and that this laptop is on the same Wi-Fi or hotspot.';
  }
  if (e.code === 'TOO_MANY_ATTEMPTS') {
    const m = Math.max(1, Math.ceil((e.retryAfterSeconds ?? 60) / 60));
    return `Too many wrong PINs. Please wait ${m} minute${m === 1 ? '' : 's'} and try again.`;
  }
  if (e.code === 'AUTH' && e.detail === 'LOCKED') return e.message || 'Wrong PIN. Please try again.';
  return e.message || 'Could not unlock. Please try again.';
}
