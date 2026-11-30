/** Backup warning + persisted "Remind me tomorrow" (AsyncStorage). Used by the Home card and the More tab dot. */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useBackupStatus } from '@/backup';
import { backupNudge, isSnoozed, SNOOZE_MS, type BackupNudge } from './backupNudge';

const SNOOZE_KEY = 'cms.backupNudge.snoozedUntil';

let snoozedUntil: number | null = null;
let loaded = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function load() {
  if (loaded) return;
  loaded = true;
  AsyncStorage.getItem(SNOOZE_KEY)
    .then((v) => {
      const n = v ? Number(v) : NaN;
      snoozedUntil = Number.isFinite(n) ? n : null;
      emit();
    })
    .catch(() => undefined);
}

function subscribe(cb: () => void) {
  load();
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
const getSnooze = () => snoozedUntil;

export function snoozeBackupNudge(now: Date = new Date()): void {
  snoozedUntil = now.getTime() + SNOOZE_MS;
  emit();
  AsyncStorage.setItem(SNOOZE_KEY, String(snoozedUntil)).catch(() => undefined);
}

export interface BackupNudgeView {
  /** What to show now ("Remind me tomorrow" applied). */
  nudge: BackupNudge | null;
  /** The warning ignoring the snooze (small dots and labels that should stay visible). */
  raw: BackupNudge | null;
  snooze(): void;
}

export function useBackupNudge(): BackupNudgeView {
  const { status, driveConfigured } = useBackupStatus();
  const until = useSyncExternalStore(subscribe, getSnooze, getSnooze);
  // re-check when the snooze runs out while the screen stays open
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);
  const snooze = useCallback(() => snoozeBackupNudge(), []);
  const raw = backupNudge(status, now, { driveConfigured });
  return { nudge: isSnoozed(until, now) ? null : raw, raw, snooze };
}
