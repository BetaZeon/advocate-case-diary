import * as DocumentPicker from 'expo-document-picker';
import { useCallback, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { formatDateTime } from '@cms/shared';
import { createBackupFile, restoreFromBackupFile, saveBackupToFolder, shareBackupFile, type BackupFileResult, type RestoreResult } from '@/backup/fileBackup';
import { listDriveSnapshots, restoreFromDrive, runDriveBackup, type DriveSnapshotInfo } from '@/backup/driveBackup';
import { formatBytes } from '@/backup/format';
import { connectGoogle, disconnectGoogle, SignInCancelled } from '@/backup/google';
import type { BackupProgress } from '@/backup/progress';
import { registerBackgroundBackup, unregisterBackgroundBackup } from '@/backup/scheduler';
import { updateStatus, useBackupStatus } from '@/backup/status';
import { Screen } from '@/components/Screen';
import { Button, Card, Divider, InfoRow, InlineError, SectionTitle } from '@/components/ui';
import { colors, font, radius, spacing, toneColors } from '@/theme';

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function ago(iso: string | undefined): string {
  if (!iso) return 'Never';
  const ms = Date.now() - Date.parse(iso);
  const min = Math.round(ms / 60000);
  const rel = min < 1 ? 'just now' : min < 60 ? `${min} min ago` : min < 48 * 60 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} days ago`;
  return `${formatDateTime(iso)} (${rel})`;
}

function confirm(title: string, message: string, action: string): Promise<boolean> {
  return new Promise((resolve) =>
    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
      { text: action, style: 'destructive', onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) }),
  );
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
        {p.filesTotal > 0 ? `${p.filesDone} / ${p.filesTotal} files` : ''}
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
    if (!(await confirm('Disconnect Google account?', 'Automatic backups stop. Backups already in your Google Drive are not deleted.', 'Disconnect'))) return;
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
      'Replace all data on this phone?',
      `This replaces ALL cases and documents on this phone with the Google Drive backup of ${formatDateTime(s.createdAt)} (${what}).\n\n` +
        'Anything added on this phone after that backup will be lost. A safety copy of the current data is kept on the phone for 7 days.',
      'Replace and restore',
    );
    if (!ok) return;
    await run('restore', async () => {
      const r = await restoreFromDrive(s, { onProgress: setProgress });
      setSnapshots(null);
      Alert.alert('Restore complete', restoredMessage(r));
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
      const go = await confirm('Not a .cdbackup file', `"${asset.name}" does not look like a Case Diary backup file. Try it anyway?`, 'Try anyway');
      if (!go) return;
    }
    const ok = await confirm(
      'Replace all data on this phone?',
      `This replaces ALL cases and documents on this phone with the contents of "${asset.name}"${asset.size ? ` (${formatBytes(asset.size)})` : ''}.\n\n` +
        'Anything added on this phone after that backup will be lost. A safety copy of the current data is kept on the phone for 7 days.',
      'Replace and restore',
    );
    if (!ok) return;
    await run('restore', async () => {
      const r = await restoreFromBackupFile(asset.uri, setProgress);
      Alert.alert('Restore complete', restoredMessage(r));
    });
  };

  const tone = warning ? toneColors[warning.level === 'danger' ? 'danger' : 'warning'] : null;

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: spacing.lg, paddingBottom: spacing.xxl }}>
        {warning && tone ? (
          <View style={[styles.banner, { backgroundColor: tone.bg }]} accessibilityLiveRegion="polite">
            <Text style={[styles.bannerText, { color: tone.fg }]}>{warning.message}</Text>
          </View>
        ) : null}

        <SectionTitle title="Google Drive (automatic, daily)" />
        <Card>
          {!driveConfigured ? (
            <Text style={styles.body}>
              Google Drive backup is not set up in this build. You can still create a backup file below and save it to Google Drive, WhatsApp,
              email or a USB drive.
            </Text>
          ) : !account ? (
            <>
              <Text style={styles.body}>
                Connect your Google account to back up every day to a &quot;Case Diary Backup&quot; folder in your own Google Drive. Case Diary can only
                see the files it creates there.
              </Text>
              <Button title="Connect Google account" icon="logo-google" onPress={connect} loading={busy === 'connect'} disabled={isBusy} style={{ marginTop: spacing.md }} />
            </>
          ) : (
            <>
              <InfoRow label="Account" value={account.email} />
              <InfoRow label="Last backup" value={ago(status.drive.lastSuccessAt)} />
              {status.drive.lastBackupBytes ? (
                <InfoRow label="Backup size" value={`${formatBytes(status.drive.lastBackupBytes)} · ${status.drive.lastDocumentCount ?? 0} documents`} />
              ) : null}
              {status.drive.lastError &&
              (!status.drive.lastSuccessAt || Date.parse(status.drive.lastError.at) > Date.parse(status.drive.lastSuccessAt)) ? (
                <InlineError message={`Last attempt ${formatDateTime(status.drive.lastError.at)} failed: ${status.drive.lastError.message}`} />
              ) : null}
              <Divider />
              <View style={styles.switchRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.switchLabel}>Only on Wi-Fi</Text>
                  <Text style={styles.muted}>Automatic backups wait for Wi-Fi. &quot;Back up now&quot; always runs.</Text>
                </View>
                <Switch
                  value={status.settings.wifiOnly}
                  onValueChange={(v) => void updateStatus((s) => ({ ...s, settings: { ...s.settings, wifiOnly: v } }))}
                  trackColor={{ true: colors.primary, false: colors.borderStrong }}
                  accessibilityLabel="Only on Wi-Fi"
                />
              </View>
              <Button title="Back up now" icon="cloud-upload-outline" onPress={backupNow} loading={busy === 'drive-backup'} disabled={isBusy} style={{ marginTop: spacing.md }} />
              <Button
                title="Restore from Google Drive"
                icon="cloud-download-outline"
                variant="secondary"
                onPress={showSnapshots}
                loading={busy === 'list'}
                disabled={isBusy}
                style={{ marginTop: spacing.sm }}
              />
              {snapshots && snapshots.length > 0 ? (
                <View style={{ marginTop: spacing.md }}>
                  <Text style={styles.switchLabel}>Choose a backup to restore</Text>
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
                        {i === 0 ? '  · latest' : ''}
                      </Text>
                      <Text style={styles.muted}>
                        {s.manifest ? `${s.manifest.counts.cases} cases · ${s.manifest.counts.documents} documents · ${formatBytes(s.totalBytes ?? 0)}` : 'Details unavailable'}
                      </Text>
                    </Pressable>
                  ))}
                  <Button title="Cancel" variant="ghost" compact onPress={() => setSnapshots(null)} />
                </View>
              ) : null}
              <Button title="Disconnect Google account" variant="ghost" compact onPress={disconnect} disabled={isBusy} style={{ marginTop: spacing.sm }} />
            </>
          )}
        </Card>

        <SectionTitle title="Backup file" />
        <Card>
          <Text style={styles.body}>
            One file with all cases and documents. Save it to Google Drive, WhatsApp, email, a computer or a USB drive, and restore it on any
            phone.
          </Text>
          <InfoRow label="Last backup file" value={ago(status.file.lastCreatedAt)} />
          {status.file.lastSize ? <InfoRow label="Size" value={formatBytes(status.file.lastSize)} /> : null}
          <Button title="Create backup file" icon="archive-outline" onPress={createFile} loading={busy === 'file-backup'} disabled={isBusy} style={{ marginTop: spacing.md }} />
          {lastFile ? (
            <View style={styles.row}>
              <Button title="Share…" icon="share-outline" variant="secondary" compact onPress={() => void run('share', () => shareBackupFile(lastFile.uri))} disabled={isBusy} style={{ flex: 1 }} />
              <Button title="Save to folder…" icon="folder-outline" variant="secondary" compact onPress={saveFile} disabled={isBusy} style={{ flex: 1 }} />
            </View>
          ) : null}
          <Button
            title="Restore from backup file"
            icon="document-attach-outline"
            variant="secondary"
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
        {notice ? <Text style={styles.notice}>{notice}</Text> : null}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { color: colors.text, fontSize: font.md, lineHeight: 21 },
  muted: { color: colors.textMuted, fontSize: font.sm },
  banner: { padding: spacing.md, borderRadius: radius.md, marginBottom: spacing.sm },
  bannerText: { fontSize: font.md, fontWeight: '600' },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.sm },
  switchLabel: { fontSize: font.md, fontWeight: '600', color: colors.text, marginBottom: 2 },
  row: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
  snapshot: { paddingVertical: spacing.md, paddingHorizontal: spacing.sm, borderRadius: radius.md, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  snapshotTitle: { fontSize: font.md, fontWeight: '600', color: colors.text },
  progressLabel: { fontSize: font.md, fontWeight: '600', color: colors.text, marginBottom: spacing.sm },
  bar: { height: 8, borderRadius: 4, backgroundColor: colors.neutralBg, overflow: 'hidden', marginBottom: spacing.sm },
  barFill: { height: 8, backgroundColor: colors.primary },
  notice: { color: colors.success, fontWeight: '600', marginTop: spacing.md },
});
