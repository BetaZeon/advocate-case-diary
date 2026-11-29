'use client';
import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { toast } from 'sonner';
import { DEFAULT_REMINDER_THRESHOLDS, profilePhoneSchema, settingsSchema } from '@cms/shared';
import { useProfile, useSession, useSetProfilePhone, useSettings, useUpdateSettings } from '@cms/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/field';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ErrorState, LoadingBlock, PageHeader } from '@/components/app/states';
import { SignedInChangePasswordForm } from '@/components/app/change-password-form';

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
      <div className="grid gap-4 sm:grid-cols-3">
        {num('vakalatnama_days', 'Vakalatnama (days)', 'From appointment date until Vakalatnama is received')}
        {num('jawabdawa_sent_days', 'Jawabdawa (days)', 'To send, and to receive the signed copy back')}
        {num('registration_days', 'Registration (days)', 'From sending for registration')}
      </div>
      <div>
        <Button type="submit" disabled={update.isPending}>
          {update.isPending ? 'Saving…' : 'Save thresholds'}
        </Button>
      </div>
    </form>
  );
}

type PhoneIn = z.input<typeof profilePhoneSchema>;

/** Mobile number used for phone + password login (stored as E.164 by rpc set_profile_phone). */
function PhoneForm({ current }: { current: string | null }) {
  const setPhone = useSetProfilePhone();
  const form = useForm<PhoneIn>({ resolver: zodResolver(profilePhoneSchema), defaultValues: { phone: current ?? '' } });
  useEffect(() => {
    form.reset({ phone: current ?? '' });
  }, [current, form]);
  const onSubmit = form.handleSubmit((v) =>
    setPhone.mutate(v.phone.trim() || null, {
      onSuccess: (stored) => {
        form.reset({ phone: stored ?? '' });
        toast.success(stored ? `Mobile number saved: ${stored}` : 'Mobile number removed');
      },
      onError: (e) => form.setError('phone', { message: e.message }, { shouldFocus: true }),
    }),
  );
  return (
    <form onSubmit={onSubmit} noValidate className="flex max-w-md flex-col gap-3 sm:flex-row sm:items-end">
      <Field
        id="profile-phone"
        label="Mobile number"
        hint="Used to sign in with mobile number + password. 10-digit Indian numbers get +91."
        error={form.formState.errors.phone?.message}
        className="flex-1"
      >
        {(p) => <Input {...p} type="tel" inputMode="tel" autoComplete="tel" placeholder="98765 43210" {...form.register('phone')} />}
      </Field>
      <Button type="submit" variant="outline" disabled={setPhone.isPending}>
        {setPhone.isPending ? 'Saving…' : 'Save number'}
      </Button>
    </form>
  );
}

export default function SettingsPage() {
  const profile = useProfile();
  const { user } = useSession();
  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Settings" />
      <Card>
        <CardHeader>
          <CardTitle>Reminder thresholds</CardTitle>
          <CardDescription>Cases pending longer than these limits are marked overdue and trigger reminders.</CardDescription>
        </CardHeader>
        <CardContent>
          <ThresholdsForm />
        </CardContent>
      </Card>
      <Card id="password">
        <CardHeader>
          <CardTitle>Change password</CardTitle>
        </CardHeader>
        <CardContent className="max-w-md">
          <SignedInChangePasswordForm />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Profile</CardTitle>
        </CardHeader>
        <CardContent>
          {profile.isLoading ? (
            <LoadingBlock rows={2} />
          ) : (
            <dl className="grid gap-3 sm:grid-cols-3">
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Name</dt>
                <dd className="text-sm">{profile.data?.full_name || '—'}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Email</dt>
                <dd className="text-sm">{profile.data?.email || user?.email || '—'}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Mobile</dt>
                <dd className="text-sm" data-testid="profile-phone-value">{profile.data?.phone || '—'}</dd>
              </div>
            </dl>
          )}
          {!profile.isLoading ? (
            <div className="mt-4 border-t pt-4">
              <PhoneForm current={profile.data?.phone ?? null} />
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
