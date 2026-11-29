'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { FullPageSpinner } from '@/components/app/states';

/** "/" → dashboard (client-side: a static export cannot redirect on the server). */
export default function Home() {
  const router = useRouter();
  useEffect(() => {
    router.replace('/dashboard/');
  }, [router]);
  return <FullPageSpinner label="Opening dashboard…" />;
}
