import * as DocumentPicker from 'expo-document-picker';
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { formatDateTime } from '@cms/shared';
import { createBackupFile, restoreFromBackupFile, saveBackupToFolder, shareBackupFile, type BackupFileResult, type RestoreResult } from '@/backup/fileBackup';
import { listDriveSnapshots, restoreFromDrive, runDriveBackup, type DriveSnapshotInfo } from '@/backup/driveBackup';
import { formatBytes } from '@/backup/format';
import { connectGoogle, disconnectGoogle, SignInCancelled } from '@/backup/google';
import type { BackupProgress } from '@/backup/progress';
import { registerBackgroundBackup, unregisterBackgroundBackup } from '@/backup/scheduler';
import { updateStatus, useBackupStatus } from '@/backup/status';
import { confirmDialog, showDialog } from '@/components/Dialog';
import { SwitchRow } from '@/components/fields';
import { Screen } from '@/components/Screen';
import { Button, Card, Divider, InfoRow, InlineError, Notice, SectionTitle } from '@/components/ui';
import { colors, font, lineHeight, radius, spacing } from '@/theme';

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function ago(iso: string | undefined): string {
  if (!iso) return 'Never';
  const ms = Date.now() - Date.parse(iso);
  const min = Math.round(ms / 60000);
  const rel =
    min < 1 ? 'just now' : min < 60 ? `${min} minutes ago` : min < 48 * 60 ? `${Math.round(min / 60)} hours ago` : `${Math.round(min / 1440)} days ago`;
  return `${formatDateTime(iso)} (${rel})`;
}

function confirm(title: string, message: string, action: string, destructive = true): Promise<boolean> {
  return confirmDialog({ title, message, confirmText: action, destructive });
}

function restoredMessage(r: RestoreResult): string {
  const base = `Restored ${r.manifest.counts.cases} cases and ${r.documentsRestored} documents from the backup of ${formatDateTime(r.manifest.created_at)}.`;
  if (r.problems.length === 0) return base;
  return `${base}\n\n${r.problems.length} document file(s) could not be restored (missing or damaged in the backup).`;
}

function ProgressCard({ p }: { p: BackupProgress }) {
  const frac = p.bytesTotal > 0 ? p.bytesDone / p.bytesTotal : p.filesTotal > 0 ? p.filesDone / p.filesTotal : 0;
  return (
    <Card style={{ marginTop: spacing.md }}>
      <Text style={styles.progressLabel} accessibilityLiveRegion="polite">
        {p.label}…
      </Text>
      <View style={styles.bar} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(frac * 100) }}>
        <View style={[styles.barFill, { width: `${Math.min(100, Math.max(2, frac * 100))}%` }]} />
      </View>
      <Text style={styles.muted}>
        {p.filesTotal > 0 ? `${p.filesDone} of ${p.filesTotal} files` : ''}
        {p.bytesTotal > 0 ? ` · ${formatBytes(p.bytesDone)} of ${formatBytes(p.bytesTotal)}` : ''}
      </Text>
      <Text style={[styles.muted, { marginTop: spacing.xs }]}>Keep the app open until this finishes.</Text>
    </Card>
  );
}

export default function BackupScreen() {
  const { status, warning, running, driveConfigured } = useBackupStatus();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [lastFile, setLastFile] = useState<BackupFileResult | null>(null);
  const [snapshots, setSnapshots] = useState<DriveSnapshotInfo[] | null>(null);
  const [progress, setProgress] = useState<BackupProgress | null>(null);

  const account = status.drive.account;
  const isBusy = !!busy || !!running;
  const shownProgress = progress ?? running?.progress ?? null;

  const run = useCallback(async (name: string, fn: () => Promise<void>) => {
    setError(null);
    setNotice(null);
    setBusy(name);
    try {
      await fn();
    } catch (e) {
      if (!(e instanceof SignInCancelled)) setError(errText(e));
    } finally {
      setBusy(null);
      setProgress(null);
    }
  }, []);

  const connect = () =>
    run('connect', async () => {
      const a = await connectGoogle();
      await registerBackgroundBackup().catch(() => undefined);
      setNotice(`Connected as ${a.email}. Backups go to the "Case Diary Backup" folder in your Google Drive.`);
    });

  const disconnect = async () => {
    if (!(await confirm('Stop backing up to Google Drive?', 'Daily backups stop. Backups already in your Google Drive are kept.', 'Disconnect Google account'))) return;
    await run('disconnect', async () => {
      await disconnectGoogle();
      await unregisterBackgroundBackup().catch(() => undefined);
      setSnapshots(null);
    });
  };

  const backupNow = () =>
    run('drive-backup', async () => {
      const r = await runDriveBackup({ onProgress: setProgress });
      setNotice(
        `Backup complete: ${r.manifest.counts.cases} cases, ${r.manifest.documents.length} documents. ` +
          `Uploaded ${formatBytes(r.uploadedBytes)} (${r.uploadedDocuments} new document${r.uploadedDocuments === 1 ? '' : 's'}).`,
      );
    });

  const showSnapshots = () =>
    run('list', async () => {
      const list = await listDriveSnapshots();
      setSnapshots(list);
      if (list.length === 0) setNotice('No backups found in your Google Drive for this account.');
    });

  const restoreDrive = async (s: DriveSnapshotInfo) => {
    const what = s.manifest ? `${s.manifest.counts.cases} cases, ${s.manifest.counts.documents} documents, ${formatBytes(s.totalBytes ?? 0)}` : 'details unavailable';
    const ok = await confirm(
      'Replace everything on this phone with this backup?',
      `All cases and documents on this phone will be replaced by the backup from ${formatDateTime(s.createdAt)} (${what}). ` +
        'Anything added after that backup will be lost; a safety copy of today’s data is kept on the phone for 7 days.',
      'Replace with backup',
    );
    if (!ok) return;
    await run('restore', async () => {
      const r = await restoreFromDrive(s, { onProgress: setProgress });
      setSnapshots(null);
      showDialog('Your backup has been restored', restoredMessage(r), [{ text: 'Done' }], { icon: 'checkmark-circle-outline' });
    });
  };

  const createFile = () =>
    run('file-backup', async () => {
      const r = await createBackupFile(setProgress);
      setLastFile(r);
      setProgress(null);
      await shareBackupFile(r.uri).catch(() => undefined);
    });

  const saveFile = () =>
    run('save', async () => {
      if (!lastFile) return;
      await saveBackupToFolder(lastFile.uri, lastFile.name);
      setNotice(`Saved ${lastFile.name}.`);
    });

  const restoreFile = async () => {
    setError(null);
    setNotice(null);
    const picked = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: false, multiple: false });
    if (picked.canceled || !picked.assets?.[0]) return;
    const asset = picked.assets[0];
    if (!/\.cdbackup$/i.test(asset.name)) {
      const go = await confirm('Use this file anyway?', `“${asset.name}” does not look like a Case Diary backup file (they end in .cdbackup).`, 'Try this file', false);
      if (!go) return;
    }
    const ok = await confirm(
      'Replace everything on this phone with this backup?',
      `All cases and documents on this phone will be replaced by “${asset.name}”${asset.size ? ` (${formatBytes(asset.size)})` : ''}. ` +
        'Anything added after that backup will be lost; a safety copy of today’s data is kept on the phone for 7 days.',
      'Replace with backup',
    );
    if (!ok) return;
    await run('restore', async () => {
      const r = await restoreFromBackupFile(asset.uri, setProgress);
      showDialog('Your backup has been restored', restoredMessage(r), [{ text: 'Done' }], { icon: 'checkmark-circle-outline' });
    });
  };

  const lastAny = [status.drive.lastSuccessAt, status.file.lastCreatedAt].filter(Boolean).sort().pop();

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: spacing.lg, paddingBottom: spacing.xxl }}>
        {warning ? (
          <Notice tone={warning.level === 'danger' ? 'danger' : 'warning'} icon="cloud-offline-outline" title={warning.message} message="Make a backup now using one of the two ways below." />
        ) : (
          <Notice
            tone={lastAny ? 'success' : 'neutral'}
            icon={lastAny ? 'checkmark-circle' : 'information-circle'}
            title={lastAny ? 'Your cases are backed up' : 'No backup yet'}
            message={lastAny ? `Last backup: ${ago(lastAny)}.` : 'Make your first backup using one of the two ways below.'}
          />
        )}
        <Text style={[styles.body, { marginTop: spacing.md }]}>
          A backup is a safe copy of all your cases and documents. If this phone is lost or broken, you can put everything back on a new phone.
        </Text>

        <SectionTitle title="Way 1: Google Drive (automatic, every day)" />
        <Card>
          {!driveConfigured ? (
            <Text style={styles.body}>
              Google Drive backup is not set up in this build. You can still create a backup file below and save it to Google Drive, WhatsApp,
              email or a USB drive.
            </Text>
          ) : !account ? (
            <>
              <Text style={styles.body}>
                Step 1: tap “Connect Google account” and choose your account. Step 2: that’s all. Case Diary then saves a copy every day to a
                “Case Diary Backup” folder in your own Google Drive, and can only see the files it creates there.
              </Text>
              <Button title="Connect Google account" icon="logo-google" onPress={connect} loading={busy === 'connect'} disabled={isBusy} style={{ marginTop: spacing.md }} />
            </>
          ) : (
            <>
              <InfoRow label="Google account" value={account.email} />
              <InfoRow label="Last backup to Google Drive" value={ago(status.drive.lastSuccessAt)} />
              {status.drive.lastBackupBytes ? (
                <InfoRow label="Backup size" value={`${formatBytes(status.drive.lastBackupBytes)} · ${status.drive.lastDocumentCount ?? 0} documents`} />
              ) : null}
              {status.drive.lastError &&
              (!status.drive.lastSuccessAt || Date.parse(status.drive.lastError.at) > Date.parse(status.drive.lastSuccessAt)) ? (
                <InlineError message={`The last backup on ${formatDateTime(status.drive.lastError.at)} did not finish: ${status.drive.lastError.message}`} />
              ) : null}
              <Divider />
              <SwitchRow
                label="Back up only on Wi-Fi"
                description={
                  status.settings.wifiOnly
                    ? 'On: daily backups wait for Wi-Fi, to save mobile data. “Back up now” always runs.'
                    : 'Off: daily backups may use mobile data.'
                }
                value={status.settings.wifiOnly}
                onChange={(v) => void updateStatus((s) => ({ ...s, settings: { ...s.settings, wifiOnly: v } }))}
              />
              <Button title="Back up now" icon="cloud-upload-outline" fullWidth onPress={backupNow} loading={busy === 'drive-backup'} disabled={isBusy} style={{ marginTop: spacing.md }} />
              <Button
                title="Restore from Google Drive"
                icon="cloud-download-outline"
                variant="secondary"
                fullWidth
                onPress={showSnapshots}
                loading={busy === 'list'}
                disabled={isBusy}
                style={{ marginTop: spacing.sm }}
              />
              {snapshots && snapshots.length > 0 ? (
                <View style={{ marginTop: spacing.md }}>
                  <Text style={styles.switchLabel}>Which backup do you want to put back? Tap one.</Text>
                  {snapshots.map((s, i) => (
                    <Pressable
                      key={s.snapshotId}
                      onPress={() => void restoreDrive(s)}
                      disabled={isBusy}
                      accessibilityRole="button"
                      style={({ pressed }) => [styles.snapshot, pressed && { backgroundColor: colors.neutralBg }]}
                    >
                      <Text style={styles.snapshotTitle}>
                        {formatDateTime(s.createdAt)}
                        {i === 0 ? ' (newest)' : ''}
                      </Text>
                      <Text style={styles.muted}>
                        {s.manifest ? `${s.manifest.counts.cases} cases · ${s.manifest.counts.documents} documents · ${formatBytes(s.totalBytes ?? 0)}` : 'Details unavailable'}
                      </Text>
                    </Pressable>
                  ))}
                  <Button title="Cancel" variant="ghost" fullWidth onPress={() => setSnapshots(null)} />
                </View>
              ) : null}
              <Button title="Disconnect Google account" variant="ghost" destructive fullWidth onPress={disconnect} disabled={isBusy} style={{ marginTop: spacing.sm }} />
            </>
          )}
        </Card>

        <SectionTitle title="Way 2: Backup file (by hand)" />
        <Card>
          <Text style={styles.body}>
            Step 1: tap “Create backup file”. Step 2: choose where to keep it, for example WhatsApp to yourself, email, or a computer. Keep it
            safe: you can restore it on any phone.
          </Text>
          <InfoRow label="Last backup file" value={ago(status.file.lastCreatedAt)} />
          {status.file.lastSize ? <InfoRow label="Size" value={formatBytes(status.file.lastSize)} /> : null}
          <Button title="Create backup file" icon="archive-outline" fullWidth onPress={createFile} loading={busy === 'file-backup'} disabled={isBusy} style={{ marginTop: spacing.md }} />
          {lastFile ? (
            <View style={styles.row}>
              <Button title="Send the file again" icon="share-outline" variant="secondary" fullWidth onPress={() => void run('share', () => shareBackupFile(lastFile.uri))} disabled={isBusy} />
              <Button title="Save to a folder" icon="folder-outline" variant="secondary" fullWidth onPress={saveFile} disabled={isBusy} />
            </View>
          ) : null}
          <Button
            title="Restore from a backup file"
            icon="document-attach-outline"
            variant="secondary"
            fullWidth
            onPress={() => void restoreFile()}
            loading={busy === 'restore' && !snapshots}
            disabled={isBusy}
            style={{ marginTop: spacing.sm }}
          />
        </Card>

        {shownProgress ? <ProgressCard p={shownProgress} /> : null}
        {error ? (
          <View style={{ marginTop: spacing.md }}>
            <InlineError message={error} />
          </View>
        ) : null}
        {notice ? <Notice tone="success" title={notice} style={{ marginTop: spacing.md }} /> : null}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { color: colors.text, fontSize: font.body, lineHeight: lineHeight.body },
  muted: { color: colors.textMuted, fontSize: font.caption },
  switchLabel: { fontSize: font.body, fontWeight: '600', color: colors.text, marginBottom: 2 },
  row: { gap: spacing.sm, marginTop: spacing.sm },
  snapshot: { minHeight: 72, justifyContent: 'center', paddingVertical: spacing.md, paddingHorizontal: spacing.sm, borderRadius: radius.md, borderBottomWidth: 1, borderColor: colors.border },
  snapshotTitle: { fontSize: font.bodyLarge, fontWeight: '600', color: colors.text },
  progressLabel: { fontSize: font.bodyLarge, fontWeight: '600', color: colors.text, marginBottom: spacing.sm },
  bar: { height: 12, borderRadius: 6, backgroundColor: colors.neutralBg, overflow: 'hidden', marginBottom: spacing.sm },
  barFill: { height: 12, backgroundColor: colors.primary },
});
