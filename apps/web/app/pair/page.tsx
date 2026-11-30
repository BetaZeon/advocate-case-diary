'use client';
import { Suspense, useEffect, useRef, useState, type ClipboardEvent, type FormEvent } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Link2, ShieldCheck, Smartphone, WifiOff } from 'lucide-react';
import { PHONE_SERVER_DEFAULTS } from '@cms/shared';
import { useAuthState, useCmsClient, usePair, type CmsError } from '@cms/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/field';
import { safeNext } from '@/lib/safe-next';
import { deviceNameFromUserAgent } from '@/lib/device-name';
import { useClientValue } from '@/lib/use-client-value';

const CODE_LENGTH = PHONE_SERVER_DEFAULTS.pairingCodeLength;

const digitsOnly = (v: string) => v.replace(/\D/g, '').slice(0, CODE_LENGTH);

function NetworkTips() {
  return (
    <ul className="mt-1 list-disc space-y-1 pl-5 text-base">
      <li>Keep this computer on the same Wi-Fi as the phone, or connect it to the phone’s hotspot.</li>
      <li>On the phone, open Case Diary → Web portal and make sure it is started.</li>
      <li>Type the address exactly as shown on the phone, e.g. http://192.168.43.1:8080.</li>
    </ul>
  );
}

function PairError({ error }: { error: CmsError }) {
  if (error.code === 'NETWORK') {
    return (
      <div role="alert" className="rounded-lg border border-red-300 bg-danger-soft px-4 py-3 text-base text-red-900">
        <p className="flex items-center gap-1.5 font-medium">
          <WifiOff className="size-4" aria-hidden /> Cannot reach your phone.
        </p>
        <NetworkTips />
      </div>
    );
  }
  let text = error.message;
  if (error.code === 'TOO_MANY_ATTEMPTS') {
    const minutes = Math.max(1, Math.ceil((error.retryAfterSeconds ?? PHONE_SERVER_DEFAULTS.pairingLockMinutes * 60) / 60));
    text = `Too many wrong codes. Pairing is locked — try again in ${minutes} minute${minutes === 1 ? '' : 's'} with the new code shown on your phone.`;
  } else if (error.code === 'AUTH') {
    text = 'That code is not correct. Check the code on your phone’s Web portal screen and try again.';
  }
  return (
    <div role="alert" className="rounded-lg border border-red-300 bg-danger-soft px-4 py-3 text-base text-red-900">
      {text}
    </div>
  );
}

const NOTICES: Record<string, string> = {
  idle: 'You were disconnected after 30 minutes of inactivity. Enter the code shown on your phone to reconnect.',
  expired: 'Your connection to the phone has ended. Enter the code shown on your phone to reconnect.',
  logout: 'This browser is disconnected from your phone.',
  forgotten: 'This laptop is no longer remembered. Enter the code shown on your phone to connect again.',
};

/** "Remember this laptop" checkbox: a big tap target (≥ 48 px), plain helper text. */
function RememberCheckbox({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="rounded-lg border border-border bg-white">
      <label htmlFor="pair-remember" className="flex min-h-14 cursor-pointer items-center gap-3 px-4 py-3">
        <input
          id="pair-remember"
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          aria-describedby="pair-remember-hint"
          className="size-7 shrink-0 cursor-pointer accent-primary focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-primary"
        />
        <span className="flex items-center gap-2 text-lg font-semibold text-foreground">
          <ShieldCheck className="size-5 shrink-0 text-primary" aria-hidden />
          Remember this laptop for {PHONE_SERVER_DEFAULTS.trustedDays} days (only on your own laptop)
        </span>
      </label>
      <p id="pair-remember-hint" className="border-t border-border px-4 py-2.5 text-base text-text-secondary">
        {checked
          ? `You will not need a new code each time. After ${PHONE_SERVER_DEFAULTS.tokenIdleMinutes} minutes without use, Case Diary asks for your app PIN instead. Untick this on a shared or office computer.`
          : 'This computer will forget the connection when you close the browser.'}
      </p>
    </div>
  );
}

function PairForm() {
  const router = useRouter();
  const params = useSearchParams();
  const client = useCmsClient();
  const state = useAuthState();
  const origin = useClientValue(() => window.location.origin, 'http://localhost');
  const host = useClientValue(() => window.location.host, '');
  const defaultDeviceName = useClientValue(() => deviceNameFromUserAgent(navigator.userAgent), '');
  const [code, setCode] = useState('');
  /** null = not edited: use the name derived from the user agent. */
  const [editedName, setDeviceName] = useState<string | null>(null);
  const deviceName = editedName ?? defaultDeviceName;
  const [remember, setRemember] = useState(true);
  const [codeError, setCodeError] = useState<string | null>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const pair = usePair();
  const reason = params.get('reason');
  const notice = reason ? NOTICES[reason] : undefined;
  const next = safeNext(params.get('next'), origin);

  // already paired (e.g. opened /pair in a paired tab): verify, then go on
  useEffect(() => {
    if (state === 'unknown') client.auth.checkSession().catch(() => undefined);
    // a remembered laptop that is locked goes back to its page, which asks for the app PIN
    if ((state === 'paired' || state === 'locked') && !pair.isPending) router.replace(next);
  }, [state, client, router, next, pair.isPending]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (code.length !== CODE_LENGTH) {
      setCodeError(`Enter the ${CODE_LENGTH}-digit code shown on your phone`);
      codeRef.current?.focus();
      return;
    }
    setCodeError(null);
    pair.mutate(
      { code, deviceName: deviceName.trim() || undefined, remember },
      {
        onSuccess: () => router.replace(next),
        onError: () => {
          setCode('');
          codeRef.current?.focus();
        },
      },
    );
  };

  const onPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const pasted = digitsOnly(e.clipboardData.getData('text'));
    if (!pasted) return;
    e.preventDefault();
    setCode(pasted);
    setCodeError(null);
  };

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <div>
        <h1 className="flex items-center gap-2 text-3xl font-bold">
          <Smartphone className="size-7 text-primary" aria-hidden /> Connect to your phone
        </h1>
        <p className="mt-2 text-lg text-text-secondary">
          On your phone open <span className="font-semibold text-foreground">Case Diary → Web portal</span> and enter the {CODE_LENGTH}-digit code shown
          there.
        </p>
      </div>
      {notice && !pair.error ? (
        <div role="status" className="rounded-lg border border-amber-300 bg-warning-soft px-4 py-3 text-base text-amber-900">
          {notice}
        </div>
      ) : null}
      {pair.error ? <PairError error={pair.error} /> : null}
      <Field id="pair-code" label="Pairing code" error={codeError ?? undefined} required>
        {(p) => (
          <Input
            {...p}
            ref={codeRef}
            value={code}
            onChange={(e) => {
              setCode(digitsOnly(e.target.value));
              setCodeError(null);
            }}
            onPaste={onPaste}
            autoFocus
            inputMode="numeric"
            pattern="[0-9]*"
            autoComplete="one-time-code"
            maxLength={CODE_LENGTH}
            placeholder={'•'.repeat(CODE_LENGTH)}
            className="min-h-16 text-center font-mono text-4xl font-bold tracking-[0.4em]"
          />
        )}
      </Field>
      <Field id="pair-device" label="Name for this computer" hint="Shown on the phone’s list of connected devices.">
        {(p) => <Input {...p} value={deviceName} onChange={(e) => setDeviceName(e.target.value)} maxLength={60} autoComplete="off" />}
      </Field>
      <RememberCheckbox checked={remember} onChange={setRemember} />
      <Button type="submit" size="lg" disabled={pair.isPending} className="w-full">
        <Link2 /> {pair.isPending ? 'Connecting…' : 'Connect'}
      </Button>
      <div className="rounded-lg bg-slate-50 px-4 py-3 text-base text-text-secondary">
        <p className="font-semibold text-foreground">Trouble connecting?</p>
        <NetworkTips />
        {host ? <p className="mt-1">This page was opened from {host}.</p> : null}
      </div>
    </form>
  );
}

/** /pair/?next=…&reason=idle|expired|logout|forgotten — replaces login, forgot-password and reset-password. */
export default function PairPage() {
  return (
    <Suspense>
      <PairForm />
    </Suspense>
  );
}
