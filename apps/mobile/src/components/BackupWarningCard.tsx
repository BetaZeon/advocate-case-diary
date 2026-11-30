import { router, type Href } from 'expo-router';
import { useBackupStatus } from '@/backup';
import { Notice } from './ui';

/** "Last backup N days ago" style warning from the backup module; tap → Backup screen. */
export function BackupWarningCard() {
  const { warning } = useBackupStatus();
  if (!warning) return null;
  return (
    <Notice
      tone={warning.level === 'danger' ? 'danger' : 'warning'}
      icon="cloud-offline-outline"
      title={warning.message}
      message="Tap to open Backup and restore."
      onPress={() => router.push('/backup' as Href)}
    />
  );
}
