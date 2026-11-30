import { backupAlert, type BackupAlert } from '@cms/api';
import type { BackupStatusInfo } from '@cms/shared';

export interface BackupBannerContent {
  tone: 'danger' | 'warning';
  text: string;
}

const STEPS_SETUP = 'On the phone, open More → Backup and restore to set it up.';
const STEPS_BACKUP = 'On the phone, open More → Backup and restore and tap “Back up now”.';

/** Words for the portal's backup banner, or null when Google Drive backup is connected and recent. */
export function backupBannerContent(status: BackupStatusInfo | null | undefined, now: Date = new Date()): BackupBannerContent | null {
  const a: BackupAlert = backupAlert(status, now);
  if (!a) return null;
  if (a.level === 'danger') return { tone: 'danger', text: `Your cases are not backed up to Google Drive. ${STEPS_SETUP}` };
  if (a.days === null) return { tone: 'warning', text: `Nothing has been backed up to Google Drive yet. ${STEPS_BACKUP}` };
  return { tone: 'warning', text: `Last backup to Google Drive was ${a.days} day${a.days === 1 ? '' : 's'} ago. ${STEPS_BACKUP}` };
}
