'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Clock, LockKeyhole } from 'lucide-react';
import { useCmsClient, useLogout } from '@cms/api';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  IDLE_CHANNEL,
  KEEPALIVE_MS,
  IDLE_OVERRIDE_KEY,
  LAST_ACTIVITY_KEY,
  effectiveTimeout,
  idlePhase,
} from '@/lib/idle-timeout';
import { useClientValue } from '@/lib/use-client-value';

const ACTIVITY_EVENTS = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'wheel', 'scroll'] as const;
const WRITE_THROTTLE_MS = 5_000;

function readLast(): number {
  const v = Number(window.localStorage.getItem(LAST_ACTIVITY_KEY));
  return Number.isFinite(v) && v > 0 ? v : Date.now();
}

/**
 * Disconnects this browser from the phone after IDLE_TIMEOUT_MS without activity (mouse, keyboard, touch, scroll, tab
 * becoming visible) in ANY open tab, with a "Stay connected" warning shortly before. The phone independently expires
 * tokens after 30 idle minutes (PHONE_SERVER_DEFAULTS.tokenIdleMinutes); while the advocate is active this component
 * pings GET /api/session at most every KEEPALIVE_MS so the phone's idle clock follows real activity, not just the
 * background long-poll. Mounted once inside the paired app shell.
 *
 * A remembered laptop ("Remember this laptop") is LOCKED instead (POST /api/lock): the app shell then shows the
 * "enter your app PIN" screen and the token is kept. Other tabs follow (BroadcastChannel 'lock').
 */
export function IdleTimeout({ onExpire, onSignedOut }: { onExpire?: () => void; onSignedOut: () => void }) {
  const [remaining, setRemaining] = useState<number | null>(null);
  const timeout = useRef(0);
  const lastWrite = useRef(0);
  const warningOpen = useRef(false);
  const done = useRef(false);
  const channel = useRef<BroadcastChannel | null>(null);
  const client = useCmsClient();
  const lastPing = useRef(0);
  const remembered = useClientValue(() => client.auth.isRemembered?.() ?? false, false);
  const signOut = useLogout();
  const signOutRef = useRef(signOut.mutate);
  const onSignedOutRef = useRef(onSignedOut);
  const onExpireRef = useRef(onExpire);
  useEffect(() => {
    signOutRef.current = signOut.mutate;
    onSignedOutRef.current = onSignedOut;
    onExpireRef.current = onExpire;
  });

  const record = useCallback((force = false) => {
    const now = Date.now();
    if (!force && now - lastWrite.current < WRITE_THROTTLE_MS) return;
    lastWrite.current = now;
    window.localStorage.setItem(LAST_ACTIVITY_KEY, String(now));
    channel.current?.postMessage({ type: 'activity', at: now });
    if (now - lastPing.current >= KEEPALIVE_MS) {
      lastPing.current = now;
      // keep the phone-side token alive while the advocate is actually working (401 → app shell sends to /pair)
      client.auth.checkSession().catch(() => undefined);
    }
  }, [client]);

  const expire = useCallback((broadcast: boolean) => {
    if (done.current) return;
    done.current = true;
    setRemaining(null);
    if (client.auth.isRemembered?.() && client.auth.lock) {
      // remembered laptop: lock (the app shell shows the PIN screen); the token stays
      if (broadcast) channel.current?.postMessage({ type: 'lock' });
      void client.auth.lock();
      return;
    }
    onExpireRef.current?.();
    if (broadcast) channel.current?.postMessage({ type: 'logout' });
    signOutRef.current(undefined, { onSettled: () => onSignedOutRef.current() });
  }, [client]);

  const tick = useCallback(() => {
    if (done.current) return;
    const p = idlePhase(Date.now(), readLast(), timeout.current);
    if (p.phase === 'expired') expire(true);
    else if (p.phase === 'warning') {
      warningOpen.current = true;
      setRemaining(p.remainingMs);
    } else if (warningOpen.current) {
      warningOpen.current = false;
      setRemaining(null);
    }
  }, [expire]);

  useEffect(() => {
    timeout.current = effectiveTimeout(window.localStorage.getItem(IDLE_OVERRIDE_KEY));
    lastPing.current = Date.now();
    // a fresh tab / sign-in counts as activity unless another tab is already tracking a more recent one
    if (!window.localStorage.getItem(LAST_ACTIVITY_KEY) || idlePhase(Date.now(), readLast(), timeout.current).phase === 'expired') {
      record(true);
    }
    channel.current = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(IDLE_CHANNEL) : null;
    if (channel.current) {
      channel.current.onmessage = (e: MessageEvent<{ type: string }>) => {
        if (e.data?.type === 'logout' || e.data?.type === 'lock') expire(false);
        else if (e.data?.type === 'activity') tick();
      };
    }
    // passive activity is ignored while the warning is shown: the advocate must click "Stay signed in"
    const onActivity = () => {
      if (!warningOpen.current) record();
    };
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      tick(); // expire first if the deadline passed while hidden
      if (!done.current && !warningOpen.current) record(true);
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === LAST_ACTIVITY_KEY) tick();
    };
    for (const ev of ACTIVITY_EVENTS) window.addEventListener(ev, onActivity, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('storage', onStorage);
    const iv = window.setInterval(tick, 1000);
    return () => {
      for (const ev of ACTIVITY_EVENTS) window.removeEventListener(ev, onActivity);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('storage', onStorage);
      window.clearInterval(iv);
      channel.current?.close();
      channel.current = null;
    };
  }, [record, tick, expire]);

  const stay = () => {
    warningOpen.current = false;
    setRemaining(null);
    record(true);
  };

  const seconds = remaining === null ? 0 : Math.max(1, Math.ceil(remaining / 1000));
  return (
    <Dialog open={remaining !== null} onOpenChange={(o) => !o && stay()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Clock className="size-5 text-amber-600" aria-hidden /> Still there?
          </DialogTitle>
          {remembered ? (
            <DialogDescription>
              For security this laptop will be locked in <span data-testid="idle-seconds">{seconds}</span> second{seconds === 1 ? '' : 's'} because of
              inactivity. To continue after that, you will need your app PIN.
            </DialogDescription>
          ) : (
            <DialogDescription>
              For security this browser will be disconnected from your phone in <span data-testid="idle-seconds">{seconds}</span> second
              {seconds === 1 ? '' : 's'} because of inactivity.
            </DialogDescription>
          )}
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => expire(true)}>
            {remembered ? (
              <>
                <LockKeyhole /> Lock now
              </>
            ) : (
              'Disconnect now'
            )}
          </Button>
          <Button onClick={stay} autoFocus>
            Stay connected
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
