'use client';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { LogOut, Menu, Plus, RefreshCw, Search, Settings, Smartphone, UserCircle, WifiOff } from 'lucide-react';
import { toast } from 'sonner';
import { useAuthState, useCmsClient, useLiveUpdates, useLogout, useProfile } from '@cms/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogTitle, SheetContent } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { pairHref } from '@/lib/routes';
import { useClientValue } from '@/lib/use-client-value';
import { useQuery } from '@tanstack/react-query';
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
    router.push(s ? `/cases/?q=${encodeURIComponent(s)}` : '/cases/');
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

/** "Connected to phone" pill: the portal only works while the phone answers. */
function ConnectionStatus() {
  const host = useClientValue(() => window.location.host, '');
  return (
    <span
      data-testid="connection-status"
      title={host ? `Connected to the Case Diary app on ${host}` : undefined}
      className="hidden items-center gap-1.5 whitespace-nowrap rounded-full border border-green-200 bg-green-50 px-2.5 py-1 text-xs font-medium text-green-800 xl:inline-flex"
    >
      <span className="size-2 rounded-full bg-green-500" aria-hidden />
      <Smartphone className="size-3.5" aria-hidden />
      Connected to phone
    </span>
  );
}

function UserMenu({ onDisconnect, disconnecting }: { onDisconnect: () => void; disconnecting: boolean }) {
  const profile = useProfile();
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
          <Link href="/settings/">
            <Settings /> Settings
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onDisconnect} disabled={disconnecting}>
          <LogOut /> Disconnect
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Unreachable({ onRetry, retrying }: { onRetry: () => void; retrying: boolean }) {
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <div role="alert" className="flex max-w-md flex-col items-center gap-3 text-center">
        <WifiOff className="size-10 text-red-400" aria-hidden />
        <h1 className="text-lg font-semibold text-slate-900">Cannot reach your phone</h1>
        <ul className="list-disc text-left text-sm text-muted-foreground">
          <li>Keep this computer on the same Wi-Fi as the phone, or on the phone’s hotspot.</li>
          <li>On the phone, open Case Diary → Web portal and check that it is running.</li>
          <li>Use the address shown on the phone’s Web portal screen.</li>
        </ul>
        <Button onClick={onRetry} disabled={retrying}>
          <RefreshCw /> {retrying ? 'Checking…' : 'Try again'}
        </Button>
      </div>
    </main>
  );
}

/** Mounted only while paired: live refresh (long-poll /api/changes) + idle disconnect. */
function PairedChrome({ children, onLeave }: { children: ReactNode; onLeave: (reason: 'idle' | 'logout') => void }) {
  const router = useRouter();
  const [drawer, setDrawer] = useState(false);
  useLiveUpdates();
  const logout = useLogout({
    onSuccess: () => router.replace(pairHref(null, 'logout')),
    onError: (e) => toast.error(e.message),
  });
  const disconnect = () => {
    onLeave('logout');
    logout.mutate();
  };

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
            <ConnectionStatus />
            <Button asChild size="sm" className="hidden sm:inline-flex">
              <Link href="/cases/new/">
                <Plus /> New Case
              </Link>
            </Button>
            <NotificationBell />
            <Button variant="ghost" size="sm" onClick={disconnect} disabled={logout.isPending} className="hidden md:inline-flex">
              <LogOut /> Disconnect
            </Button>
            <UserMenu onDisconnect={disconnect} disconnecting={logout.isPending} />
          </div>
        </header>
        <main id="main" className="mx-auto w-full max-w-[1400px] flex-1 p-3 sm:p-5">
          {children}
        </main>
        <IdleTimeout onExpire={() => onLeave('idle')} onSignedOut={() => router.replace(pairHref(null, 'idle'))} />
      </div>
    </div>
  );
}

/**
 * Guard for every app page: verifies the stored pairing token once ('unknown' → GET /api/session); unpaired (no token,
 * logout, or ANY 401 from any call — the transport flips the auth state) → /pair/?next=<current page>.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const client = useCmsClient();
  const state = useAuthState();
  /** Set just before an idle/manual logout: the logout unmounts the paired UI, so the guard does that redirect. */
  const leaving = useRef<'idle' | 'logout' | null>(null);
  /** Did this tab start with a stored token? Then losing it means the session expired (or the phone revoked it). */
  const hadToken = useRef(state !== 'unpaired');
  // a stored token is verified once per tab (GET /api/session); NETWORK → "Cannot reach your phone" screen
  const check = useQuery({
    queryKey: ['web', 'session-check'],
    queryFn: () => client.auth.checkSession(),
    enabled: state === 'unknown',
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });

  useEffect(() => {
    if (state !== 'unpaired') return;
    if (leaving.current) {
      router.replace(pairHref(null, leaving.current));
      return;
    }
    const here = `${window.location.pathname}${window.location.search}`;
    router.replace(pairHref(here, hadToken.current ? 'expired' : undefined));
  }, [state, router]);

  if (state === 'unknown' && check.isError) return <Unreachable onRetry={() => void check.refetch()} retrying={check.isFetching} />;
  if (state !== 'paired' && state !== 'unlocked') return <FullPageSpinner label={state === 'unpaired' ? 'Opening the pairing page…' : 'Connecting to your phone…'} />;

  return (
    <PairedChrome
      onLeave={(reason) => {
        leaving.current = reason;
      }}
    >
      {children}
    </PairedChrome>
  );
}
