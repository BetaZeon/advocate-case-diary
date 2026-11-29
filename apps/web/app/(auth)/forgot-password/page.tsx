'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useSendPasswordReset } from '@cms/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/field';

const schema = z.object({ email: z.string().trim().email('Enter a valid email address') });

export default function ForgotPasswordPage() {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const reset = useSendPasswordReset();
  const form = useForm<z.input<typeof schema>>({ resolver: zodResolver(schema), defaultValues: { email: '' } });
  const onSubmit = form.handleSubmit((v) =>
    reset.mutate({ email: v.email, redirectTo: `${window.location.origin}/reset-password` }, { onSuccess: () => setSentTo(v.email) }),
  );

  if (sentTo) {
    return (
      <div className="flex flex-col gap-3" role="status">
        <h1 className="text-lg font-semibold">Check your email</h1>
        <p className="text-sm text-muted-foreground">
          If an account exists for <strong>{sentTo}</strong>, a password reset link has been sent. Open it on this device to choose a new password.
        </p>
        <Link href="/login" className="text-sm text-primary hover:underline">
          Back to sign in
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <div>
        <h1 className="text-lg font-semibold">Forgot password</h1>
        <p className="text-sm text-muted-foreground">Enter your account email and we will send you a reset link.</p>
      </div>
      {reset.error ? (
        <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {reset.error.message}
        </div>
      ) : null}
      <Field id="email" label="Email" error={form.formState.errors.email?.message} required>
        {(p) => <Input {...p} type="email" autoComplete="email" autoFocus {...form.register('email')} />}
      </Field>
      <Button type="submit" disabled={reset.isPending}>
        {reset.isPending ? 'Sending…' : 'Send reset link'}
      </Button>
      <Link href="/login" className="text-center text-sm text-primary hover:underline">
        Back to sign in
      </Link>
    </form>
  );
}
