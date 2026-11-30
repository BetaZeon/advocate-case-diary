/**
 * Over-the-air updates (EAS Update, channel "production").
 *
 * expo-updates already checks on every cold start (checkAutomatically: ON_LOAD) and applies a downloaded update on
 * the next start. On top of that, when the app comes back to the foreground (at most every 30 min) we check, download
 * in the background, and offer "Restart now" so the advocate gets fixes the same day. Data is never touched.
 */
import * as Updates from 'expo-updates';
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { showDialog } from '@/components/Dialog';

const MIN_INTERVAL_MS = 30 * 60_000;

async function checkAndOffer(): Promise<void> {
  const r = await Updates.checkForUpdateAsync();
  if (!r.isAvailable) return;
  const f = await Updates.fetchUpdateAsync();
  if (!f.isNew) return;
  showDialog(
    'An update is ready',
    'A newer version of Case Diary has been downloaded. Restart the app to use it. Your cases are not changed.',
    [
      { text: 'Later', style: 'cancel' },
      { text: 'Restart now', onPress: () => void Updates.reloadAsync() },
    ],
    { icon: 'cloud-download-outline' },
  );
}

/** Mount once in the root layout. */
export function useOtaUpdates(enabled: boolean): void {
  const last = useRef(0);
  useEffect(() => {
    if (!enabled || __DEV__ || !Updates.isEnabled) return;
    const run = () => {
      if (Date.now() - last.current < MIN_INTERVAL_MS) return;
      last.current = Date.now();
      checkAndOffer().catch(() => {
        /* offline or server busy: try again later */
      });
    };
    run();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') run();
    });
    return () => sub.remove();
  }, [enabled]);
}

/** For the About dialog: which update is running. */
export function currentUpdateLabel(): string {
  if (!Updates.isEnabled || Updates.isEmbeddedLaunch || !Updates.createdAt) return 'built-in version';
  const d = Updates.createdAt;
  return `update of ${d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}`;
}
