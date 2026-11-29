import type { Metadata, Viewport } from 'next';
import './globals.css';
import { Providers } from '@/lib/providers';

export const metadata: Metadata = {
  title: { default: 'Advocate Case Diary', template: '%s · Advocate Case Diary' },
  description: 'Case management portal for insurance-assigned MACT cases, served by the advocate’s phone',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#0b1a3a' };

/**
 * Static export: every page is pre-rendered HTML + client components. The CSP comes from out/_headers.json
 * (scripts/generate-headers.mjs hashes the inline scripts of each page), served by the phone / devserver.
 */
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-IN">
      <body className="min-h-screen antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
