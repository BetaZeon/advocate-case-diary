'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useSession } from '@cms/api';
import { ChangePasswordForm } from '@/components/app/change-password-form';

export default function ResetPasswordPage() {
  const router = useRouter();
  const { session, isLoading } = useSession();
  const [waited, setWaited] = useState(false);

  // supabase-js parses the recovery tokens from the URL on init; give it a moment before declaring the link invalid.
  useEffect(() => {
    const t = setTimeout(() => setWaited(true), 2500);
    return () => clearTimeout(t);
  }, []);

  if (isLoading || (!session && !waited)) {
    return <p className="text-sm text-muted-foreground" role="status">Verifying reset link…</p>;
  }
  if (!session) {
    return (
      <div className="flex flex-col gap-3" role="alert">
        <h1 className="text-lg font-semibold">Link invalid or expired</h1>
        <p className="text-sm text-muted-foreground">Request a new password reset link and open it on this device.</p>
        <Link href="/forgot-password" className="text-sm text-primary hover:underline">
          Request a new link
        </Link>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-lg font-semibold">Choose a new password</h1>
        <p className="text-sm text-muted-foreground">Signed in as {session.user.email ?? session.user.phone}.</p>
      </div>
      <ChangePasswordForm onDone={() => router.replace('/dashboard')} submitLabel="Set new password" />
    </div>
  );
}
