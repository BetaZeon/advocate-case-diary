'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { KeyRound, LockKeyhole, Scale } from 'lucide-react';
import { PHONE_SERVER_DEFAULTS } from '@cms/shared';
import { useCmsClient, useLogout, useUnlock } from '@cms/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/field';
import { IDLE_CHANNEL, LAST_ACTIVITY_KEY } from '@/lib/idle-timeout';
import { unlockErrorText } from '@/lib/unlock';

const PIN_MAX = 6;

/**
 * Full-page "Welcome back" screen for a remembered laptop that is locked (after inactivity on this laptop or on the
 * phone). The app PIN is checked by the phone (POST /api/unlock). Covers the app, which stays mounted underneath so
 * nothing typed is lost.
 */
export function UnlockScreen({ onUsePairingCode }: { onUsePairingCode?: () => void }) {
  const client = useCmsClient();
  const [pin, setPin] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const pinRef = useRef<HTMLInputElement>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const unlock = useUnlock();
  // clears the token from both storages and revokes it; the app shell then opens /pair
  const logout = useLogout();

  // another tab unlocked (same remembered token): ask the phone, which ends this tab's lock too
  useEffect(() => {
    channel.current = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(IDLE_CHANNEL) : null;
    if (channel.current) {
      channel.current.onmessage = (e: MessageEvent<{ type: string }>) => {
        if (e.data?.type === 'unlocked') client.auth.checkSession().catch(() => undefined);
      };
    }
    return () => {
      channel.current?.close();
      channel.current = null;
    };
  }, [client]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (pin.length < 4) {
      setFieldError('Enter your app PIN (4 to 6 numbers).');
      pinRef.current?.focus();
      return;
    }
    setFieldError(null);
    unlock.mutate(
      { pin },
      {
        onSuccess: () => {
          const now = Date.now();
          window.localStorage.setItem(LAST_ACTIVITY_KEY, String(now));
          channel.current?.postMessage({ type: 'unlocked', at: now });
        },
        onError: (err) => {
          setPin('');
          setFieldError(unlockErrorText(err));
          pinRef.current?.focus();
        },
      },
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="unlock-title"
      data-testid="unlock-screen"
      className="fixed inset-0 z-[60] flex flex-col items-center justify-center overflow-y-auto bg-background p-4"
    >
      <div className="mb-6 flex items-center gap-3 text-foreground">
        <Scale className="size-9 text-primary" aria-hidden />
        <span className="text-2xl font-bold tracking-tight">Advocate Case Diary</span>
      </div>
      <form onSubmit={submit} noValidate className="flex w-full max-w-lg flex-col gap-5 rounded-xl border bg-white p-6 sm:p-8">
        <div>
          <h1 id="unlock-title" className="flex items-center gap-2 text-3xl font-bold">
            <LockKeyhole className="size-7 shrink-0 text-primary" aria-hidden /> Welcome back — enter your app PIN to continue
          </h1>
          <p className="mt-2 text-lg text-text-secondary">
            This laptop is remembered, so you do not need a new code. For your safety it was locked after{' '}
            {PHONE_SERVER_DEFAULTS.tokenIdleMinutes} minutes without use. Type the PIN you use to open Case Diary on your phone.
          </p>
        </div>
        <Field id="unlock-pin" label="App PIN" error={fieldError ?? undefined} required>
          {(p) => (
            <Input
              {...p}
              ref={pinRef}
              type="password"
              value={pin}
              onChange={(e) => {
                setPin(e.target.value.replace(/\D/g, '').slice(0, PIN_MAX));
                setFieldError(null);
              }}
              autoFocus
              inputMode="numeric"
              pattern="[0-9]*"
              autoComplete="off"
              maxLength={PIN_MAX}
              placeholder="••••"
              className="min-h-16 text-center font-mono text-4xl font-bold tracking-[0.5em]"
            />
          )}
        </Field>
        <Button type="submit" size="lg" disabled={unlock.isPending || logout.isPending} className="w-full">
          <KeyRound /> {unlock.isPending ? 'Checking…' : 'Unlock'}
        </Button>
        <Button
          type="button"
          variant="link"
          className="min-h-12 self-center text-lg"
          disabled={logout.isPending}
          onClick={() => {
            onUsePairingCode?.();
            logout.mutate();
          }}
        >
          Use a pairing code instead
        </Button>
      </form>
    </div>
  );
}
