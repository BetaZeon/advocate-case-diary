import type { Metadata, Viewport } from 'next';
import './globals.css';
import { Providers } from '@/lib/providers';

export const metadata: Metadata = {
  title: { default: 'Advocate Case Diary', template: '%s · Advocate Case Diary' },
  description: 'Case management portal for insurance-assigned MACT cases',
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#0b1a3a' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-IN">
      <body className="min-h-screen antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
