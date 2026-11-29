'use client';
import { Suspense, useEffect } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { loginSchema } from '@cms/shared';
import { useSession, useSignIn } from '@cms/api';
import { LogIn } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/field';
import { safeNext } from '@/lib/safe-next';

type LoginValues = z.input<typeof loginSchema>;

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get('next'), typeof window === 'undefined' ? 'http://localhost' : window.location.origin);
  const { session, isLoading } = useSession();
  const idleNotice = params.get('reason') === 'idle';
  const signIn = useSignIn();
  const form = useForm<LoginValues>({ resolver: zodResolver(loginSchema), defaultValues: { identifier: '', password: '' } });

  useEffect(() => {
    if (!isLoading && session) router.replace(next);
  }, [isLoading, session, next, router]);

  const onSubmit = form.handleSubmit((v) =>
    signIn.mutate(
      { identifier: v.identifier, password: v.password },
      { onSuccess: () => router.replace(next) },
    ),
  );

  const { errors } = form.formState;
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <div>
        <h1 className="text-lg font-semibold">Sign in</h1>
        <p className="text-sm text-muted-foreground">Use your email address or registered mobile number.</p>
      </div>
      {idleNotice && !signIn.error ? (
        <div role="status" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          You were signed out after 30 minutes of inactivity. Please sign in again.
        </div>
      ) : null}
      {signIn.error ? (
        <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {signIn.error.message}
        </div>
      ) : null}
      <Field id="identifier" label="Email or mobile number" error={errors.identifier?.message} required>
        {(p) => <Input {...p} autoComplete="username" autoFocus placeholder="name@example.com or 98765 43210" {...form.register('identifier')} />}
      </Field>
      <Field id="password" label="Password" error={errors.password?.message} required>
        {(p) => <Input {...p} type="password" autoComplete="current-password" {...form.register('password')} />}
      </Field>
      <Button type="submit" disabled={signIn.isPending} className="w-full">
        <LogIn /> {signIn.isPending ? 'Signing in…' : 'Sign in'}
      </Button>
      <Link href="/forgot-password" className="text-center text-sm text-primary hover:underline">
        Forgot password?
      </Link>
    </form>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
