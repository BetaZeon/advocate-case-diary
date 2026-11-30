'use client';
import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { toast } from 'sonner';
import { DEFAULT_REMINDER_THRESHOLDS, PHONE_SERVER_DEFAULTS, formatDateTime, settingsSchema } from '@cms/shared';
import { profileUpdateSchema, useProfile, useSettings, useUpdateProfile, useUpdateSettings } from '@cms/api';
import { getCmsClient } from '@/lib/cms-client';
import { useClientValue } from '@/lib/use-client-value';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/field';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorState, LoadingBlock, PageHeader } from '@/components/app/states';

type In = z.input<typeof settingsSchema>;
type Out = z.output<typeof settingsSchema>;

function ThresholdsForm() {
  const q = useSettings();
  const update = useUpdateSettings();
  const form = useForm<In, unknown, Out>({ resolver: zodResolver(settingsSchema), defaultValues: { ...DEFAULT_REMINDER_THRESHOLDS } });
  useEffect(() => {
    if (q.data) form.reset({ vakalatnama_days: q.data.vakalatnama_days, jawabdawa_sent_days: q.data.jawabdawa_sent_days, registration_days: q.data.registration_days });
  }, [q.data, form]);
  if (q.isLoading) return <LoadingBlock rows={3} />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const { errors } = form.formState;
  const onSubmit = form.handleSubmit((v) =>
    update.mutate(v, { onSuccess: () => toast.success('Reminder thresholds saved'), onError: (e) => toast.error(e.message) }),
  );
  const num = (name: keyof In, label: string, hint: string) => (
    <Field id={`s-${name}`} label={label} hint={hint} error={errors[name]?.message} required>
      {(p) => <Input {...p} type="number" min={1} max={365} step={1} inputMode="numeric" {...form.register(name)} />}
    </Field>
  );
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <div className="grid gap-5 sm:grid-cols-3">
        {num('vakalatnama_days', 'Vakalatnama (days)', 'Days after the appointment date to wait for the signed Vakalatnama.')}
        {num('jawabdawa_sent_days', 'Jawabdawa (days)', 'Days allowed to send the Jawabdawa, and again to get the signed copy back.')}
        {num('registration_days', 'Registration (days)', 'Days after sending a case for registration.')}
      </div>
      <div>
        <Button type="submit" size="lg" disabled={update.isPending}>
          {update.isPending ? 'Saving…' : 'Save thresholds'}
        </Button>
      </div>
    </form>
  );
}

type ProfileIn = z.input<typeof profileUpdateSchema>;

/** The advocate's name / email / mobile (shown on reports and in the phone app). */
function ProfileForm() {
  const profile = useProfile();
  const update = useUpdateProfile();
  const form = useForm<ProfileIn>({ resolver: zodResolver(profileUpdateSchema), defaultValues: { full_name: '', email: '', phone: '' } });
  useEffect(() => {
    if (profile.data) form.reset({ full_name: profile.data.full_name ?? '', email: profile.data.email ?? '', phone: profile.data.phone ?? '' });
  }, [profile.data, form]);
  if (profile.isLoading) return <LoadingBlock rows={3} />;
  if (profile.isError) return <ErrorState error={profile.error} onRetry={() => void profile.refetch()} />;
  const { errors } = form.formState;
  const onSubmit = form.handleSubmit(() => {
    const v = form.getValues();
    update.mutate(
      { full_name: v.full_name ?? '', email: v.email ?? '', phone: v.phone ?? '' },
      {
        onSuccess: (p) => {
          form.reset({ full_name: p.full_name ?? '', email: p.email ?? '', phone: p.phone ?? '' });
          toast.success('Profile saved');
        },
        onError: (e) => {
          const fe = e.fieldErrors ?? {};
          let focused = false;
          for (const k of ['full_name', 'email', 'phone'] as const) {
            const msg = fe[k]?.[0];
            if (msg) {
              form.setError(k, { message: msg }, { shouldFocus: !focused });
              focused = true;
            }
          }
          if (!focused) toast.error(e.message);
        },
      },
    );
  });
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <div className="grid gap-5 sm:grid-cols-3">
        <Field id="profile-name" label="Advocate name" error={errors.full_name?.message}>
          {(p) => <Input {...p} autoComplete="name" maxLength={120} {...form.register('full_name')} />}
        </Field>
        <Field id="profile-email" label="Email" error={errors.email?.message}>
          {(p) => <Input {...p} type="email" autoComplete="email" maxLength={254} {...form.register('email')} />}
        </Field>
        <Field id="profile-phone" label="Mobile number" hint="A 10-digit number is saved with +91 in front." error={errors.phone?.message}>
          {(p) => <Input {...p} type="tel" inputMode="tel" autoComplete="tel" placeholder="98765 43210" {...form.register('phone')} />}
        </Field>
      </div>
      <div>
        <Button type="submit" size="lg" disabled={update.isPending}>
          {update.isPending ? 'Saving…' : 'Save profile'}
        </Button>
      </div>
    </form>
  );
}

/** Where this portal is served from and which paired device this browser is. */
function ConnectionInfo() {
  const host = useClientValue(() => window.location.host, '');
  const session = useQuery({ queryKey: ['web', 'session'], queryFn: () => getCmsClient().session(), staleTime: 60_000, retry: false });
  const device = session.data;
  const rows: [string, string][] = [
    ['Phone address', host || '—'],
    ['This computer', device?.name || '—'],
    ['Connected since', device ? formatDateTime(device.paired_at) : '—'],
  ];
  return (
    <div className="flex flex-col gap-4 text-base">
      <dl className="grid gap-3 sm:grid-cols-3">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt className="text-sm font-semibold text-text-secondary">{k}</dt>
            <dd className="mt-0.5 break-words text-lg" data-testid={k === 'Phone address' ? 'phone-address' : undefined}>
              {v}
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-text-secondary">
        All case data and documents are stored on your phone. Normally this browser keeps only a temporary key for this tab;
        it is disconnected after {PHONE_SERVER_DEFAULTS.tokenIdleMinutes} minutes without activity, or when you click
        Disconnect. If you chose “Remember this laptop”, the key is kept for {PHONE_SERVER_DEFAULTS.trustedDays} days and,
        after {PHONE_SERVER_DEFAULTS.tokenIdleMinutes} minutes without activity, Case Diary asks for your app PIN instead of
        a new code. Click Disconnect to make this laptop forget it. To remove this computer for good, use the phone’s Web
        portal screen.
      </p>
    </div>
  );
}

export default function SettingsPage() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Settings" description="Your details, when cases count as overdue, and how this computer is connected to your phone." />
      <Card>
        <CardHeader>
          <CardTitle>Your details</CardTitle>
          <CardDescription>Your name and contact details. They are printed on your reports.</CardDescription>
        </CardHeader>
        <CardContent>
          <ProfileForm />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Reminders</CardTitle>
          <CardDescription>
            How many days a case may wait at each step before it is marked overdue and you get a reminder.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ThresholdsForm />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Connection to your phone</CardTitle>
          <CardDescription>Where this website comes from and which computer you are using.</CardDescription>
        </CardHeader>
        <CardContent>
          <ConnectionInfo />
        </CardContent>
      </Card>
    </div>
  );
}
