import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import * as LocalAuthentication from 'expo-local-authentication';
import { setDriveRestoreGuard } from '@/backup/driveBackup';
import { InactivityMonitor, type AppStateName } from '@/session/inactivity';
import { LOCK_IDLE_TIMEOUT_MS, type ResetTicket, type StartResetResult, type VerifyResult } from './pin';
import { eraseEverything } from './eraseApp';
import { RecoveryOfferModal } from './RecoveryOffer';
import { driveRestoreGate, SCREEN_LOCK_FAILED_TEXT } from './restoreChoices';
import { pinVault } from './vault';

export type LockStatus = 'loading' | 'setup' | 'locked' | 'unlocked';

export interface LockApi {
  status: LockStatus;
  /** Verify the PIN and unlock. */
  unlock(pin: string): Promise<VerifyResult>;
  /** Fingerprint / face unlock (only when enabled and enrolled). Resolves true when unlocked. */
  unlockWithBiometrics(): Promise<boolean>;
  lock(): void;
  /** First run: store the PIN + the recovery code the user has written down, and unlock. */
  completeSetup(pin: string, recoveryCode: string): Promise<void>;
  /** True after "Erase and start again" until setup is completed (first-run screen shows the restore hint). */
  erased: boolean;
  /** Does the phone have its own screen lock (PIN / pattern / password)? */
  deviceLockAvailable(): Promise<boolean>;
  /** Show the phone's own screen-lock prompt. */
  verifyWithDevice(promptMessage?: string): Promise<boolean>;
  /**
   * Before a Google Drive restore: after "Erase and start again", asks for the phone's screen lock (when it has one).
   * Resolves true when the restore may go ahead. Also enforced inside restoreFromDrive.
   */
  confirmDriveRestore(): Promise<boolean>;
  /** Forgotten PIN, step 1. */
  startResetWithDevice(): Promise<StartResetResult | { ok: false; reason: 'device_failed' }>;
  startResetWithCode(code: string): Promise<StartResetResult>;
  /** Step 2: new PIN saved. Returns the new recovery code to show (null if unchanged). Stays locked until finishReset. */
  completeReset(ticket: ResetTicket, newPin: string): Promise<string | null>;
  finishReset(): void;
  /** Check the PIN without changing the lock state (same attempt limits). */
  verifyPin(pin: string): Promise<VerifyResult>;
  newRecoveryCode(): string;
  saveRecoveryCode(code: string): Promise<void>;
  /** Last resort: wipes all data on the phone and returns to first-run setup. */
  eraseAndStartAgain(): Promise<void>;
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

async function deviceLockAvailable(): Promise<boolean> {
  try {
    return (await LocalAuthentication.getEnrolledLevelAsync()) >= LocalAuthentication.SecurityLevel.SECRET;
  } catch {
    return false;
  }
}

async function verifyWithDevice(promptMessage = 'Verify it’s you'): Promise<boolean> {
  if (!(await deviceLockAvailable())) return false;
  try {
    const r = await LocalAuthentication.authenticateAsync({
      promptMessage,
      promptDescription: 'Use your phone’s screen lock (PIN, pattern, password or fingerprint).',
      cancelLabel: 'Cancel',
      disableDeviceFallback: false,
    });
    return r.success;
  } catch {
    return false;
  }
}

async function confirmDriveRestore(): Promise<boolean> {
  const gate = driveRestoreGate({ erasedBefore: await pinVault.needsRestoreCheck(), screenLockAvailable: await deviceLockAvailable() });
  if (gate === 'allow') return true;
  const ok = await verifyWithDevice('Confirm it’s you to bring back your data');
  if (ok) await pinVault.clearRestoreCheck();
  return ok;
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
  const [erased, setErased] = useState(false);
  const [offerCode, setOfferCode] = useState<string | null>(null);
  const busyRef = useRef(false);
  const resetDone = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [isSet, bio, usable, wasErased] = await Promise.all([pinVault.isSet(), pinVault.biometricEnabled(), biometricsUsable(), pinVault.wasErased()]);
      if (cancelled) return;
      setErased(!isSet && wasErased);
      setBioEnabled(bio);
      setBioAvailable(usable);
      setStatus(isSet ? 'locked' : 'setup');
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Every Google Drive restore (first-run setup or More → Backup) goes through the erased-phone screen-lock check.
  useEffect(() => {
    setDriveRestoreGuard(async () => {
      if (!(await confirmDriveRestore())) throw new Error(SCREEN_LOCK_FAILED_TEXT);
    });
    return () => setDriveRestoreGuard(null);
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

  /** Installs from before recovery codes: offer one once, right after an unlock. */
  const maybeOfferRecovery = useCallback(async () => {
    try {
      if ((await pinVault.hasRecoveryCode()) || (await pinVault.recoveryOffered())) return;
      await pinVault.setRecoveryOffered();
      setOfferCode(pinVault.newRecoveryCode());
    } catch {
      /* optional */
    }
  }, []);

  const unlock = useCallback(
    async (pin: string) => {
      const r = await pinVault.verify(pin);
      if (r.ok) {
        setStatus('unlocked');
        void maybeOfferRecovery();
      }
      return r;
    },
    [maybeOfferRecovery],
  );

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
      void maybeOfferRecovery();
    }
    return r.success;
  }, [biometricEnabled, maybeOfferRecovery]);

  const completeSetup = useCallback(async (pin: string, recoveryCode: string) => {
    await pinVault.setPin(pin);
    await pinVault.saveRecoveryCode(recoveryCode);
    await pinVault.clearErased();
    setErased(false);
    setStatus('unlocked');
  }, []);

  const completeReset = useCallback(async (ticket: ResetTicket, newPin: string) => {
    const r = await pinVault.completeReset(ticket, newPin);
    resetDone.current = true;
    return r.newRecoveryCode;
  }, []);

  const finishReset = useCallback(() => {
    if (!resetDone.current) return;
    resetDone.current = false;
    setStatus('unlocked');
  }, []);

  const eraseAndStartAgain = useCallback(async () => {
    await eraseEverything();
    setBioEnabled(false);
    setErased(true);
    setStatus('setup');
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
      erased,
      deviceLockAvailable,
      verifyWithDevice,
      confirmDriveRestore,
      startResetWithDevice: () => pinVault.startResetWithDeviceAuth(() => verifyWithDevice()),
      startResetWithCode: (c) => pinVault.startResetWithRecoveryCode(c),
      completeReset,
      finishReset,
      verifyPin: (p) => pinVault.verify(p),
      newRecoveryCode: () => pinVault.newRecoveryCode(),
      saveRecoveryCode: (c) => pinVault.saveRecoveryCode(c),
      eraseAndStartAgain,
      changePin: (c, n) => pinVault.changePin(c, n),
      biometricEnabled,
      biometricAvailable,
      setBiometricEnabled,
      setBusy: (b) => {
        busyRef.current = b;
        if (!b) monitor.notifyIdle();
      },
    }),
    [status, unlock, unlockWithBiometrics, completeSetup, erased, completeReset, finishReset, eraseAndStartAgain, biometricEnabled, biometricAvailable, setBiometricEnabled, monitor],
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
      <RecoveryOfferModal
        code={status === 'unlocked' ? offerCode : null}
        onSaved={async (c) => {
          await pinVault.saveRecoveryCode(c);
          setOfferCode(null);
        }}
        onLater={() => setOfferCode(null)}
      />
    </LockContext.Provider>
  );
}

const styles = StyleSheet.create({ flex: { flex: 1 } });
