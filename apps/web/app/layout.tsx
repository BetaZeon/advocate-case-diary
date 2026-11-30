import type { Metadata, Viewport } from 'next';
import './globals.css';
import { Providers } from '@/lib/providers';

export const metadata: Metadata = {
  title: { default: 'Advocate Case Diary', template: '%s · Advocate Case Diary' },
  description: 'Case management portal for insurance-assigned MACT cases, served by the advocate’s phone',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#ffffff' };

/**
 * Static export: every page is pre-rendered HTML + client components. The CSP comes from out/_headers.json
 * (scripts/generate-headers.mjs hashes the inline scripts of each page), served by the phone / devserver.
 */
/** Applies the saved "Text size" (localStorage cms.textScale) before first paint; hashed into the CSP by generate-headers. */
const TEXT_SCALE_SCRIPT =
  "try{var s=localStorage.getItem('cms.textScale');if(s==='large'||s==='xlarge')document.documentElement.classList.add('text-scale-'+s)}catch(e){}";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-IN" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: TEXT_SCALE_SCRIPT }} />
      </head>
      <body className="min-h-screen antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
