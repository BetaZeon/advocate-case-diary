import type { Metadata } from 'next';
import { Scale } from 'lucide-react';

export const metadata: Metadata = { title: 'Connect to your phone' };

export default function PairLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-br from-navy-900 via-navy-800 to-navy-700 p-4">
      <div className="mb-6 flex items-center gap-2 text-white">
        <Scale className="size-7" aria-hidden />
        <span className="text-xl font-semibold tracking-tight">Advocate Case Diary</span>
      </div>
      <div className="w-full max-w-sm rounded-lg bg-white p-6 shadow-xl">{children}</div>
      <p className="mt-6 text-xs text-slate-300">Your data stays on your phone · For authorised use only</p>
    </main>
  );
}
