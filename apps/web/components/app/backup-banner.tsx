'use client';
import { AlertTriangle, CloudOff } from 'lucide-react';
import { useBackupStatus } from '@cms/api';
import { backupBannerContent } from '@/lib/backup-banner';
import { cn } from '@/lib/utils';

/**
 * "Your cases are not backed up" banner at the top of every page. Red while Google Drive backup is not connected on
 * the phone, amber when the last Drive backup is 3+ days old, hidden when connected and recent. Waits for the first
 * answer so it does not flash; a failed request shows nothing (the portal has its own "cannot reach" screens).
 */
export function BackupBanner() {
  const q = useBackupStatus();
  if (!q.isSuccess) return null;
  const c = backupBannerContent(q.data);
  if (!c) return null;
  const Icon = c.tone === 'danger' ? CloudOff : AlertTriangle;
  return (
    <div
      role="alert"
      data-testid="backup-banner"
      data-tone={c.tone}
      className={cn(
        'mb-5 flex items-start gap-3 rounded-xl border-2 px-4 py-3 text-base font-semibold',
        c.tone === 'danger' ? 'border-red-300 bg-danger-soft text-red-900' : 'border-amber-300 bg-warning-soft text-amber-900',
      )}
    >
      <Icon className="mt-0.5 size-6 shrink-0" aria-hidden />
      <p>{c.text}</p>
    </div>
  );
}
