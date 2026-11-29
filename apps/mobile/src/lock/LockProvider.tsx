import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import * as LocalAuthentication from 'expo-local-authentication';
import { InactivityMonitor, type AppStateName } from '@/session/inactivity';
import { LOCK_IDLE_TIMEOUT_MS, type VerifyResult } from './pin';
import { pinVault } from './vault';

export type LockStatus = 'loading' | 'setup' | 'locked' | 'unlocked';

export interface LockApi {
  status: LockStatus;
  /** Verify the PIN and unlock. */
  unlock(pin: string): Promise<VerifyResult>;
  /** Fingerprint / face unlock (only when enabled and enrolled). Resolves true when unlocked. */
  unlockWithBiometrics(): Promise<boolean>;
  lock(): void;
  /** First run: store the PIN and unlock. */
  completeSetup(pin: string): Promise<void>;
  changePin(current: string, next: string): Promise<VerifyResult>;
  biometricEnabled: boolean;
  biometricAvailable: boolean;
  setBiometricEnabled(on: boolean): Promise<void>;
  /** Mark the app busy (scanner/picker/share sheet open) so the idle timer does not lock mid-flow. */
  setBusy(busy: boolean): void;
}

const LockContext = createContext<LockApi | null>(null);

export function useLock(): LockApi {
  const v = useContext(LockContext);
  if (!v) throw new Error('useLock must be used inside <LockProvider>');
  return v;
}

/** Optional variant for components that may render outside the provider (tests). */
export function useLockStatus(): LockStatus | null {
  return useContext(LockContext)?.status ?? null;
}

async function biometricsUsable(): Promise<boolean> {
  try {
    return (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync());
  } catch {
    return false;
  }
}

/**
 * App lock. Starts locked on every cold start (or in first-run setup when no PIN exists yet) and re-locks after
 * LOCK_IDLE_TIMEOUT_MS without interaction, time in the background included.
 */
export function LockProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<LockStatus>('loading');
  const [biometricEnabled, setBioEnabled] = useState(false);
  const [biometricAvailable, setBioAvailable] = useState(false);
  const busyRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [isSet, bio, usable] = await Promise.all([pinVault.isSet(), pinVault.biometricEnabled(), biometricsUsable()]);
      if (cancelled) return;
      setBioEnabled(bio);
      setBioAvailable(usable);
      setStatus(isSet ? 'locked' : 'setup');
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const [monitor] = useState(
    () =>
      new InactivityMonitor({
        now: Date.now,
        timers: { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) },
        appState: {
          current: () => AppState.currentState as AppStateName,
          subscribe: (l) => {
            const sub = AppState.addEventListener('change', (s) => l(s as AppStateName));
            return () => sub.remove();
          },
        },
        isBusy: () => busyRef.current,
        onWarn: () => {},
        onWarnCleared: () => {},
        onTimeout: () => setStatus((s) => (s === 'unlocked' ? 'locked' : s)),
        timeoutMs: LOCK_IDLE_TIMEOUT_MS,
        warningMs: 0,
      }),
  );

  useEffect(() => {
    if (status !== 'unlocked') return;
    monitor.start();
    return () => monitor.stop();
  }, [status, monitor]);

  const unlock = useCallback(async (pin: string) => {
    const r = await pinVault.verify(pin);
    if (r.ok) setStatus('unlocked');
    return r;
  }, []);

  const unlockWithBiometrics = useCallback(async () => {
    if (!biometricEnabled || !(await biometricsUsable())) return false;
    if (await pinVault.lockedUntil()) return false;
    const r = await LocalAuthentication.authenticateAsync({
      promptMessage: 'Unlock Case Diary',
      cancelLabel: 'Use PIN',
      disableDeviceFallback: true,
    });
    if (r.success) {
      await pinVault.resetFailures();
      setStatus('unlocked');
    }
    return r.success;
  }, [biometricEnabled]);

  const completeSetup = useCallback(async (pin: string) => {
    await pinVault.setPin(pin);
    setStatus('unlocked');
  }, []);

  const setBiometricEnabled = useCallback(async (on: boolean) => {
    if (on) {
      const r = await LocalAuthentication.authenticateAsync({ promptMessage: 'Confirm fingerprint', disableDeviceFallback: true, cancelLabel: 'Cancel' });
      if (!r.success) return;
    }
    await pinVault.setBiometricEnabled(on);
    setBioEnabled(on);
  }, []);

  const api = useMemo<LockApi>(
    () => ({
      status,
      unlock,
      unlockWithBiometrics,
      lock: () => setStatus((s) => (s === 'unlocked' ? 'locked' : s)),
      completeSetup,
      changePin: (c, n) => pinVault.changePin(c, n),
      biometricEnabled,
      biometricAvailable,
      setBiometricEnabled,
      setBusy: (b) => {
        busyRef.current = b;
        if (!b) monitor.notifyIdle();
      },
    }),
    [status, unlock, unlockWithBiometrics, completeSetup, biometricEnabled, biometricAvailable, setBiometricEnabled, monitor],
  );

  return (
    <LockContext.Provider value={api}>
      <View
        style={styles.flex}
        onStartShouldSetResponderCapture={() => {
          if (status === 'unlocked') monitor.activity();
          return false;
        }}
      >
        {children}
      </View>
    </LockContext.Provider>
  );
}

const styles = StyleSheet.create({ flex: { flex: 1 } });
