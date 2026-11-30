import { Ionicons } from '@expo/vector-icons';
import NetInfo from '@react-native-community/netinfo';
import * as DocumentPicker from 'expo-document-picker';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Pressable, StyleSheet, Text, View } from 'react-native';
import { isDriveConfigured } from '@/backup/config';
import { listDriveSnapshots, restoreFromDrive, type DriveSnapshotInfo } from '@/backup/driveBackup';
import { restoreFromBackupFile, type RestoreResult } from '@/backup/fileBackup';
import { formatBytes } from '@/backup/format';
import { connectGoogle, disconnectGoogle } from '@/backup/google';
import type { BackupProgress } from '@/backup/progress';
import { registerBackgroundBackup } from '@/backup/scheduler';
import { Button } from '@/components/ui';
import { colors, radius, spacing } from '@/theme';
import { useLock } from './LockProvider';
import { lockColors, PRIMARY_HEIGHT, type } from './lockTheme';
import {
  isOnline,
  looksLikeBackupFile,
  OFFLINE_TEXT,
  restoreErrorText,
  restoreOptions,
  SCREEN_LOCK_FAILED_TEXT,
  snapshotRows,
  type SnapshotRow,
} from './restoreChoices';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

type Chosen =
  | { kind: 'google'; snap: DriveSnapshotInfo; row: SnapshotRow }
  | { kind: 'file'; uri: string; name: string; size: number | null };

type Step =
  | { name: 'source' }
  | { name: 'working'; text: string }
  | { name: 'list'; email: string; snapshots: DriveSnapshotInfo[] }
  | { name: 'confirm'; chosen: Chosen }
  | { name: 'running'; chosen: Chosen }
  | { name: 'error'; text: string; retry: () => void };

async function online(): Promise<boolean> {
  try {
    return isOnline(await NetInfo.fetch());
  } catch {
    return true; // unknown: let the request itself fail with a clear message
  }
}

/**
 * First-run "I've used Case Diary before — bring my data back": Google Drive (sign in → pick a backup → restore) or
 * a backup file. Calls `onRestored` once the data is on the phone; the PIN is set afterwards by SetupScreen.
 */
export function RestoreSetup({ onBack, onRestored }: { onBack: () => void; onRestored: (r: RestoreResult) => void | Promise<void> }) {
  const lock = useLock();
  const opts = restoreOptions({ driveConfigured: isDriveConfigured(), erased: lock.erased });
  const [step, setStep] = useState<Step>({ name: 'source' });
  const [progress, setProgress] = useState<BackupProgress | null>(null);
  /** Google account signed in during this flow with nothing restored yet: signed out again when the user leaves. */
  const [account, setAccount] = useState<string | null>(null);
  /** The last list of Drive backups, so "Choose a different backup" does not sign in again. */
  const [list, setList] = useState<{ email: string; snapshots: DriveSnapshotInfo[] } | null>(null);

  const forgetGoogle = async () => {
    setList(null);
    if (!account) return;
    setAccount(null);
    await disconnectGoogle().catch(() => undefined);
  };

  const toSource = () => {
    void forgetGoogle();
    setStep({ name: 'source' });
  };

  const fail = (e: unknown, source: 'google' | 'file', retry: () => void) => {
    const text = restoreErrorText(e, source);
    if (text === null) setStep({ name: 'source' });
    else setStep({ name: 'error', text, retry });
  };

  async function openGoogle(signedIn: string | null): Promise<void> {
    let email = signedIn;
    const again = () => void openGoogle(email);
    if (!(await online())) return setStep({ name: 'error', text: OFFLINE_TEXT, retry: again });
    setStep({ name: 'working', text: 'Checking it’s you…' });
    if (!(await lock.confirmDriveRestore())) return setStep({ name: 'error', text: SCREEN_LOCK_FAILED_TEXT, retry: again });
    try {
      if (!email) {
        setStep({ name: 'working', text: 'Signing in to Google…' });
        email = (await connectGoogle()).email;
        setAccount(email);
      }
      setStep({ name: 'working', text: 'Looking for your backups in Google Drive…' });
      const snapshots = await listDriveSnapshots();
      setList({ email, snapshots });
      setStep({ name: 'list', email, snapshots });
    } catch (e) {
      fail(e, 'google', again);
    }
  }

  const otherAccount = async () => {
    await forgetGoogle();
    await openGoogle(null);
  };

  const pickFile = async () => {
    try {
      const picked = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: false, multiple: false });
      const asset = picked.canceled ? null : picked.assets?.[0];
      if (!asset) return;
      setStep({ name: 'confirm', chosen: { kind: 'file', uri: asset.uri, name: asset.name, size: asset.size ?? null } });
    } catch (e) {
      fail(e, 'file', () => void pickFile());
    }
  };

  const runRestore = async (chosen: Chosen): Promise<void> => {
    const again = () => void runRestore(chosen);
    if (chosen.kind === 'google' && !(await online())) return setStep({ name: 'error', text: OFFLINE_TEXT, retry: again });
    setProgress(null);
    setStep({ name: 'running', chosen });
    try {
      const r = chosen.kind === 'google' ? await restoreFromDrive(chosen.snap, { onProgress: setProgress }) : await restoreFromBackupFile(chosen.uri, setProgress);
      if (chosen.kind === 'google') {
        // Keep the account linked: daily backups continue from this phone.
        setAccount(null);
        await registerBackgroundBackup().catch(() => undefined);
      }
      await onRestored(r);
    } catch (e) {
      fail(e, chosen.kind, again);
    } finally {
      setProgress(null);
    }
  };

  const back: (() => void) | null =
    step.name === 'source'
      ? onBack
      : step.name === 'confirm' && step.chosen.kind === 'google' && list
        ? () => setStep({ name: 'list', ...list })
        : step.name === 'running' || step.name === 'working'
          ? null
          : toSource;

  // Android back button follows the on-screen Back (and does nothing while a restore runs).
  const backRef = useRef(back);
  useEffect(() => {
    backRef.current = back;
  });
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      backRef.current?.();
      return true;
    });
    return () => sub.remove();
  }, []);

  return (
    <View style={s.wrap}>
      {back ? (
        <Pressable onPress={back} accessibilityRole="button" accessibilityLabel="Back" hitSlop={12} style={s.back}>
          <Ionicons name="chevron-back" size={24} color={colors.primary} />
          <Text style={s.backText}>Back</Text>
        </Pressable>
      ) : null}

      {step.name === 'source' ? (
        <>
          <Text style={s.title} accessibilityRole="header">
            Bring your data back
          </Text>
          <Text style={s.body}>Where is your backup?</Text>
          <BigChoice
            icon="logo-google"
            title="Sign in with Google"
            text="Your daily backup in Google Drive. Use the same Google account as on your old phone."
            onPress={() => void openGoogle(null)}
            disabled={!opts.google.enabled}
            note={opts.google.note}
            testID="restore-google"
          />
          <BigChoice
            icon="document-attach-outline"
            title="Restore from a backup file"
            text="A file ending in .cdbackup that you saved or sent to yourself."
            onPress={() => void pickFile()}
            testID="restore-file"
          />
        </>
      ) : null}

      {step.name === 'working' ? (
        <View style={s.center} accessibilityLiveRegion="polite">
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={s.body}>{step.text}</Text>
        </View>
      ) : null}

      {step.name === 'list' ? <SnapshotList email={step.email} snapshots={step.snapshots} onPick={(chosen) => setStep({ name: 'confirm', chosen })} onOtherAccount={() => void otherAccount()} /> : null}

      {step.name === 'confirm' ? <Confirm chosen={step.chosen} onRestore={() => void runRestore(step.chosen)} onCancel={back ?? toSource} /> : null}

      {step.name === 'running' ? <Running progress={progress} source={step.chosen.kind} /> : null}

      {step.name === 'error' ? (
        <>
          <Text style={s.title} accessibilityRole="header">
            That did not work
          </Text>
          <View style={s.danger} accessibilityLiveRegion="polite">
            <Ionicons name="alert-circle" size={24} color={colors.danger} />
            <Text style={s.dangerText}>{step.text}</Text>
          </View>
          <Button title="Try again" icon="refresh" onPress={step.retry} style={{ minHeight: PRIMARY_HEIGHT }} testID="restore-retry" />
          <Button title="Choose another way" variant="secondary" onPress={toSource} />
        </>
      ) : null}
    </View>
  );
}

function SnapshotList({ email, snapshots, onPick, onOtherAccount }: { email: string; snapshots: DriveSnapshotInfo[]; onPick: (c: Chosen) => void; onOtherAccount: () => void }) {
  const rows = snapshotRows(snapshots);
  const byId = new Map(snapshots.map((x) => [x.snapshotId, x]));
  if (rows.length === 0) {
    return (
      <>
        <Text style={s.title} accessibilityRole="header">
          No backups found
        </Text>
        <Text style={s.body}>
          There is no Case Diary backup in the Google Drive of {email}. If your old phone used a different Google account, sign in with that one.
        </Text>
        <Button title="Use a different Google account" icon="person-outline" onPress={onOtherAccount} style={{ minHeight: PRIMARY_HEIGHT }} />
      </>
    );
  }
  return (
    <>
      <Text style={s.title} accessibilityRole="header">
        Choose a backup
      </Text>
      <Text style={s.body}>Signed in as {email}. The newest backup is at the top. Tap the one you want.</Text>
      {rows.map((r) => (
        <Pressable
          key={r.key}
          onPress={() => onPick({ kind: 'google', snap: byId.get(r.key)!, row: r })}
          accessibilityRole="button"
          accessibilityLabel={r.accessibilityLabel}
          android_ripple={{ color: 'rgba(0,0,0,0.08)' }}
          style={({ pressed }) => [s.option, r.newest && s.optionNewest, pressed && { opacity: 0.85 }]}
          testID={`snapshot-${r.key}`}
        >
          <Ionicons name="cloud-done-outline" size={26} color={colors.primary} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={s.optionTitle}>{r.title}</Text>
            <Text style={s.optionText}>{r.details}</Text>
            {r.device ? <Text style={s.optionText}>{r.device}</Text> : null}
          </View>
          <Ionicons name="chevron-forward" size={22} color={lockColors.textSecondary} />
        </Pressable>
      ))}
      <Button title="Use a different Google account" icon="person-outline" variant="ghost" onPress={onOtherAccount} />
    </>
  );
}

function Confirm({ chosen, onRestore, onCancel }: { chosen: Chosen; onRestore: () => void; onCancel: () => void }) {
  return (
    <>
      <Text style={s.title} accessibilityRole="header">
        Restore this backup?
      </Text>
      <View style={s.summary}>
        <Ionicons name={chosen.kind === 'google' ? 'cloud-download-outline' : 'document-attach-outline'} size={26} color={colors.primary} />
        <View style={{ flex: 1, gap: 2 }}>
          {chosen.kind === 'google' ? (
            <>
              <Text style={s.optionTitle}>Backup from {chosen.row.title}</Text>
              <Text style={s.optionText}>{chosen.row.details}</Text>
              {chosen.row.device ? <Text style={s.optionText}>{chosen.row.device}</Text> : null}
            </>
          ) : (
            <>
              <Text style={s.optionTitle}>{chosen.name}</Text>
              {chosen.size ? <Text style={s.optionText}>{formatBytes(chosen.size)}</Text> : null}
            </>
          )}
        </View>
      </View>
      {chosen.kind === 'file' && !looksLikeBackupFile(chosen.name) ? (
        <View style={s.warn}>
          <Ionicons name="warning-outline" size={22} color={colors.warning} />
          <Text style={s.warnText}>This file does not end in .cdbackup, so it may not be a Case Diary backup. You can still try it.</Text>
        </View>
      ) : null}
      <Text style={s.body}>
        Your cases and documents from this backup will be put on this phone.
        {chosen.kind === 'google' ? ' This can take a few minutes. Keep the phone connected to the internet.' : ''}
      </Text>
      <Button title="Restore this backup" icon="cloud-download-outline" onPress={onRestore} style={{ minHeight: PRIMARY_HEIGHT }} testID="restore-confirm" />
      <Button title={chosen.kind === 'google' ? 'Choose a different backup' : 'Cancel'} variant="secondary" onPress={onCancel} />
    </>
  );
}

function Running({ progress, source }: { progress: BackupProgress | null; source: 'google' | 'file' }) {
  const p = progress;
  const frac = p ? (p.bytesTotal > 0 ? p.bytesDone / p.bytesTotal : p.filesTotal > 0 ? p.filesDone / p.filesTotal : 0) : 0;
  const pct = Math.round(Math.min(1, Math.max(0, frac)) * 100);
  const counts = p
    ? [p.filesTotal > 0 ? `${p.filesDone} of ${p.filesTotal} files` : '', p.bytesTotal > 0 ? `${formatBytes(p.bytesDone)} of ${formatBytes(p.bytesTotal)}` : '']
        .filter(Boolean)
        .join(' · ')
    : '';
  return (
    <>
      <Text style={s.title} accessibilityRole="header">
        Bringing your data back…
      </Text>
      <Text style={s.bodyStrong} accessibilityLiveRegion="polite">
        {p?.label ?? (source === 'google' ? 'Connecting to Google Drive' : 'Opening the backup file')}…
      </Text>
      <View style={s.bar} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: pct }}>
        <View style={[s.barFill, { width: `${Math.max(2, pct)}%` }]} />
      </View>
      {counts ? <Text style={s.body}>{counts}</Text> : null}
      <View style={s.warn}>
        <Ionicons name="phone-portrait-outline" size={22} color={colors.warning} />
        <Text style={s.warnText}>Keep the app open until this finishes.</Text>
      </View>
    </>
  );
}

/** A big tappable choice card (also used by the first screen of SetupScreen). */
export function BigChoice({
  icon,
  title,
  text,
  onPress,
  disabled,
  note,
  testID,
}: {
  icon: IconName;
  title: string;
  text: string;
  onPress: () => void;
  disabled?: boolean;
  /** Shown under the text, e.g. why the choice is not available. */
  note?: string | null;
  testID?: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      accessibilityLabel={[title, text, note].filter(Boolean).join('. ')}
      android_ripple={{ color: 'rgba(0,0,0,0.08)' }}
      style={({ pressed }) => [s.option, s.big, pressed && { opacity: 0.85 }, disabled && s.disabled]}
      testID={testID}
    >
      <Ionicons name={icon} size={30} color={disabled ? lockColors.textSecondary : colors.primary} />
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={s.optionTitle}>{title}</Text>
        <Text style={s.optionText}>{text}</Text>
        {note ? (
          <View style={s.noteRow}>
            <Ionicons name="information-circle-outline" size={20} color={colors.text} />
            <Text style={s.noteText}>{note}</Text>
          </View>
        ) : null}
      </View>
      {disabled ? null : <Ionicons name="chevron-forward" size={24} color={lockColors.textSecondary} />}
    </Pressable>
  );
}

const s = StyleSheet.create({
  wrap: { gap: spacing.md },
  back: { flexDirection: 'row', alignItems: 'center', minHeight: 48, alignSelf: 'flex-start', gap: 2 },
  backText: { fontSize: type.body, fontWeight: '600', color: colors.primary },
  title: { fontSize: type.title, fontWeight: '700', color: colors.text },
  body: { fontSize: type.body, lineHeight: 25, color: lockColors.textSecondary },
  bodyStrong: { fontSize: type.bodyLarge, fontWeight: '600', color: colors.text },
  center: { alignItems: 'center', gap: spacing.md, paddingVertical: spacing.xl },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 72,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
  },
  optionNewest: { borderColor: colors.primary, borderWidth: 1.5 },
  big: { minHeight: 96, paddingVertical: spacing.lg },
  disabled: { backgroundColor: colors.neutralBg },
  optionTitle: { fontSize: type.bodyLarge, fontWeight: '600', color: colors.text },
  optionText: { fontSize: type.caption, lineHeight: 21, color: lockColors.textSecondary },
  noteRow: { flexDirection: 'row', gap: spacing.xs, alignItems: 'flex-start', marginTop: spacing.xs },
  noteText: { flex: 1, fontSize: type.caption, fontWeight: '600', color: colors.text },
  summary: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md, borderRadius: radius.md, backgroundColor: lockColors.infoSoft },
  bar: { height: 14, borderRadius: 7, backgroundColor: colors.neutralBg, overflow: 'hidden' },
  barFill: { height: 14, backgroundColor: colors.primary },
  warn: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start', backgroundColor: lockColors.warningSoft, borderRadius: radius.md, padding: spacing.md },
  warnText: { flex: 1, fontSize: type.body, fontWeight: '600', color: colors.text },
  danger: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start', backgroundColor: lockColors.dangerSoft, borderRadius: radius.md, padding: spacing.md },
  dangerText: { flex: 1, fontSize: type.body, fontWeight: '600', color: colors.text },
});
