import type { Metadata } from 'next';
import { Scale } from 'lucide-react';

export const metadata: Metadata = { title: 'Connect to your phone' };

export default function PairLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-background p-4">
      <div className="mb-6 flex items-center gap-3 text-foreground">
        <Scale className="size-9 text-primary" aria-hidden />
        <span className="text-2xl font-bold tracking-tight">Advocate Case Diary</span>
      </div>
      <div className="w-full max-w-lg rounded-xl border bg-white p-6 sm:p-8">{children}</div>
      <p className="mt-6 text-sm text-muted-foreground">Your data stays on your phone · For authorised use only</p>
    </main>
  );
}
