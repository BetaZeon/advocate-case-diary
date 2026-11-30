import Link from 'next/link';
import { Home, SearchX } from 'lucide-react';

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background p-6 text-center">
      <SearchX className="size-14 text-muted-foreground" aria-hidden />
      <h1 className="text-3xl font-bold tracking-tight text-foreground">Page not found</h1>
      <p className="max-w-md text-lg text-text-secondary">
        This page does not exist. The link may be old or mistyped. Go back to the dashboard to carry on.
      </p>
      <Link
        href="/dashboard/"
        className="inline-flex min-h-[3.125rem] items-center gap-2 rounded-lg bg-primary px-6 py-2 text-lg font-semibold text-primary-foreground hover:bg-primary-pressed"
      >
        <Home className="size-5" aria-hidden /> Go to Dashboard
      </Link>
    </main>
  );
}
