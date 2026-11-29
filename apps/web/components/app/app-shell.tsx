'use client';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { KeyRound, LogOut, Menu, Plus, Search, UserCircle } from 'lucide-react';
import { toast } from 'sonner';
import { useProfile, useSession, useSignOut } from '@cms/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogTitle, SheetContent } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { SidebarNav } from './nav';
import { NotificationBell } from './notification-bell';
import { FullPageSpinner } from './states';
import { IdleTimeout } from './idle-timeout';

function GlobalSearch() {
  const router = useRouter();
  const [q, setQ] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const s = q.trim();
    router.push(s ? `/cases?q=${encodeURIComponent(s)}` : '/cases');
  };
  return (
    <form role="search" onSubmit={submit} className="relative w-full max-w-md">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
      <Input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search case ID, number, claimant, claim no., vehicle…"
        aria-label="Search cases"
        className="pl-8"
      />
    </form>
  );
}

function UserMenu() {
  const router = useRouter();
  const profile = useProfile();
  const signOut = useSignOut({
    onSuccess: () => router.replace('/login'),
    onError: (e) => toast.error(e.message),
  });
  const name = profile.data?.full_name || profile.data?.email || 'Advocate';
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className="gap-2 px-2" aria-label="User menu">
          <UserCircle className="size-5" />
          <span className="hidden max-w-40 truncate text-sm md:inline">{name}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel>
          <span className="block truncate text-slate-900">{name}</span>
          {profile.data?.email ? <span className="block truncate font-normal">{profile.data.email}</span> : null}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/settings#password">
            <KeyRound /> Change password
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => signOut.mutate()}>
          <LogOut /> Log out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { session, isLoading } = useSession();
  const [drawer, setDrawer] = useState(false);
  /** Set by IdleTimeout just before it signs out, so the redirect explains why. */
  const idleExpired = useRef(false);

  useEffect(() => {
    if (!isLoading && !session) {
      router.replace(idleExpired.current ? '/login?reason=idle' : `/login?next=${encodeURIComponent(pathname)}`);
    }
  }, [isLoading, session, router, pathname]);

  if (isLoading || !session) return <FullPageSpinner label={isLoading ? 'Loading…' : 'Redirecting to sign in…'} />;

  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 lg:block">
        <SidebarNav />
      </aside>
      <Dialog open={drawer} onOpenChange={setDrawer}>
        <SheetContent aria-describedby={undefined}>
          <DialogTitle className="sr-only">Navigation menu</DialogTitle>
          <SidebarNav onNavigate={() => setDrawer(false)} />
        </SheetContent>
      </Dialog>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-white/95 px-3 backdrop-blur sm:px-4">
          <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open menu" onClick={() => setDrawer(true)}>
            <Menu className="size-5" />
          </Button>
          <GlobalSearch />
          <div className="ml-auto flex items-center gap-1">
            <Button asChild size="sm" className="hidden sm:inline-flex">
              <Link href="/cases/new">
                <Plus /> New Case
              </Link>
            </Button>
            <NotificationBell userId={session.user.id} />
            <UserMenu />
          </div>
        </header>
        <main id="main" className="mx-auto w-full max-w-[1400px] flex-1 p-3 sm:p-5">
          {children}
        </main>
        <IdleTimeout
          onExpire={() => {
            idleExpired.current = true;
          }}
          onSignedOut={() => router.replace('/login?reason=idle')}
        />
      </div>
    </div>
  );
}
