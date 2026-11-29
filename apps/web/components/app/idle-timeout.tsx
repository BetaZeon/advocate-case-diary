'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Clock } from 'lucide-react';
import { useSignOut } from '@cms/api';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  IDLE_CHANNEL,
  IDLE_OVERRIDE_KEY,
  LAST_ACTIVITY_KEY,
  effectiveTimeout,
  idlePhase,
} from '@/lib/idle-timeout';

const ACTIVITY_EVENTS = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'wheel', 'scroll'] as const;
const WRITE_THROTTLE_MS = 5_000;

function readLast(): number {
  const v = Number(window.localStorage.getItem(LAST_ACTIVITY_KEY));
  return Number.isFinite(v) && v > 0 ? v : Date.now();
}

/**
 * Signs the advocate out after IDLE_TIMEOUT_MS without activity (mouse, keyboard, touch, scroll, tab becoming visible)
 * in ANY open tab, with a "Stay signed in" warning shortly before. Mounted once inside the signed-in app shell.
 */
export function IdleTimeout({ onExpire, onSignedOut }: { onExpire?: () => void; onSignedOut: () => void }) {
  const [remaining, setRemaining] = useState<number | null>(null);
  const timeout = useRef(0);
  const lastWrite = useRef(0);
  const warningOpen = useRef(false);
  const done = useRef(false);
  const channel = useRef<BroadcastChannel | null>(null);
  const signOut = useSignOut();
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
  }, []);

  const expire = useCallback((broadcast: boolean) => {
    if (done.current) return;
    done.current = true;
    setRemaining(null);
    onExpireRef.current?.();
    if (broadcast) channel.current?.postMessage({ type: 'logout' });
    signOutRef.current(undefined, { onSettled: () => onSignedOutRef.current() });
  }, []);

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
    // a fresh tab / sign-in counts as activity unless another tab is already tracking a more recent one
    if (!window.localStorage.getItem(LAST_ACTIVITY_KEY) || idlePhase(Date.now(), readLast(), timeout.current).phase === 'expired') {
      record(true);
    }
    channel.current = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(IDLE_CHANNEL) : null;
    if (channel.current) {
      channel.current.onmessage = (e: MessageEvent<{ type: string }>) => {
        if (e.data?.type === 'logout') expire(false);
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
          <DialogDescription>
            For security you will be signed out in <span data-testid="idle-seconds">{seconds}</span> second{seconds === 1 ? '' : 's'} because
            of inactivity.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => expire(true)}>
            Sign out now
          </Button>
          <Button onClick={stay} autoFocus>
            Stay signed in
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
