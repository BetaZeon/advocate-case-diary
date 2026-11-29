import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import './globals.css';
import { Providers } from '@/lib/providers';

export const metadata: Metadata = {
  title: { default: 'Advocate Case Diary', template: '%s · Advocate Case Diary' },
  description: 'Case management portal for insurance-assigned MACT cases',
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#0b1a3a' };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Reading the request headers makes every page render dynamically, so each response carries the per-request CSP
  // nonce set by middleware.ts (Next.js applies it to its scripts automatically).
  await headers();
  return (
    <html lang="en-IN">
      <body className="min-h-screen antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
