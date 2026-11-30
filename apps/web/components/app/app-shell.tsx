'use client';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { LogOut, Menu, RefreshCw, Search, Settings, Smartphone, UserCircle, WifiOff } from 'lucide-react';
import { toast } from 'sonner';
import { useAuthState, useCmsClient, useLiveUpdates, useLogout, useProfile } from '@cms/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogTitle, SheetContent } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { pairHref } from '@/lib/routes';
import { useClientValue } from '@/lib/use-client-value';
import { useQuery } from '@tanstack/react-query';
import { BackupBanner } from './backup-banner';
import { SidebarNav } from './nav';
import { NotificationBell } from './notification-bell';
import { FullPageSpinner } from './states';
import { IdleTimeout } from './idle-timeout';
import { TextSizeControl } from './text-size';
import { UnlockScreen } from './unlock-screen';

function GlobalSearch() {
  const router = useRouter();
  const [q, setQ] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const s = q.trim();
    router.push(s ? `/cases/?q=${encodeURIComponent(s)}` : '/cases/');
  };
  return (
    <form role="search" onSubmit={submit} className="relative w-full max-w-xl">
      <Search className="pointer-events-none absolute left-3.5 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search by name, case no., claim no., vehicle…"
        aria-label="Search cases"
        className="pl-11"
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
      className="inline-flex items-center gap-2 whitespace-nowrap rounded-full border border-green-300 bg-success-soft px-3 py-1 text-sm font-semibold text-green-800"
    >
      <span className="size-2.5 rounded-full bg-success" aria-hidden />
      <Smartphone className="size-4" aria-hidden />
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
        <Button variant="ghost" className="gap-2 px-3" aria-label="User menu">
          <UserCircle />
          <span className="hidden max-w-48 truncate xl:inline">{name}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel>
          <span className="block truncate text-foreground">{name}</span>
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
      <div role="alert" className="flex max-w-lg flex-col items-center gap-4 rounded-xl border bg-white p-8 text-center">
        <WifiOff className="size-12 text-danger" aria-hidden />
        <h1 className="text-3xl font-bold text-foreground">Cannot reach your phone</h1>
        <p className="text-base text-text-secondary">Please check these three things, then press “Try again”.</p>
        <ul className="list-disc space-y-2 pl-5 text-left text-base text-text-secondary">
          <li>Keep this computer on the same Wi-Fi as the phone, or on the phone’s hotspot.</li>
          <li>On the phone, open Case Diary → Web portal and check that it is running.</li>
          <li>Use the address shown on the phone’s Web portal screen.</li>
        </ul>
        <Button size="lg" onClick={onRetry} disabled={retrying}>
          <RefreshCw /> {retrying ? 'Checking…' : 'Try again'}
        </Button>
      </div>
    </main>
  );
}

/**
 * Mounted while paired: live refresh (long-poll /api/changes) + idle disconnect. While a remembered laptop is locked it
 * stays mounted (nothing typed is lost) but inert and hidden under the PIN screen, without the idle timer.
 */
function PairedChrome({ children, onLeave, locked = false }: { children: ReactNode; onLeave: (reason: 'idle' | 'logout') => void; locked?: boolean }) {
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

  const footer = (
    <div className="flex flex-col items-stretch gap-2">
      <ConnectionStatus />
      <Button variant="outline" size="sm" onClick={disconnect} disabled={logout.isPending} className="w-full">
        <LogOut /> Disconnect
      </Button>
    </div>
  );

  return (
    <div className="flex min-h-screen" inert={locked} aria-hidden={locked || undefined}>
      <aside className="sticky top-0 hidden h-screen w-[17rem] shrink-0 lg:block">
        <SidebarNav footer={footer} />
      </aside>
      <Dialog open={drawer} onOpenChange={setDrawer}>
        <SheetContent aria-describedby={undefined}>
          <DialogTitle className="sr-only">Navigation menu</DialogTitle>
          <SidebarNav onNavigate={() => setDrawer(false)} footer={footer} />
        </SheetContent>
      </Dialog>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex flex-wrap items-center gap-x-2 gap-y-2 border-b bg-white px-3 py-2.5 sm:px-6">
          <Button variant="outline" className="px-3 lg:hidden" onClick={() => setDrawer(true)}>
            <Menu /> Menu
          </Button>
          <div className="order-last w-full sm:order-none sm:w-auto sm:flex-1">
            <GlobalSearch />
          </div>
          <div className="ml-auto flex items-center gap-1">
            <TextSizeControl />
            <NotificationBell />
            <UserMenu onDisconnect={disconnect} disconnecting={logout.isPending} />
          </div>
        </header>
        <main id="main" className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-5 sm:px-6 lg:px-8 lg:py-7">
          <BackupBanner />
          {children}
        </main>
        {locked ? null : <IdleTimeout onExpire={() => onLeave('idle')} onSignedOut={() => router.replace(pairHref(null, 'idle'))} />}
      </div>
    </div>
  );
}

/**
 * Guard for every app page: verifies the stored pairing token once ('unknown' → GET /api/session); unpaired (no token,
 * logout, or ANY 401 from any call — the transport flips the auth state) → /pair/?next=<current page>; locked (a
 * remembered laptop after inactivity: 401 with detail LOCKED) → full-page "enter your app PIN" screen.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const client = useCmsClient();
  const state = useAuthState();
  /** Set just before an idle/manual logout: the logout unmounts the paired UI, so the guard does that redirect.
   *  'pair' = "Use a pairing code instead" on the PIN screen (back to /pair for this page, no notice). */
  const leaving = useRef<'idle' | 'logout' | 'pair' | null>(null);
  /** Was this remembered laptop locked just before it lost its token? Then it was forgotten (too many wrong PINs, the
   *  phone disconnected it, or its 30 days ended). */
  const prevState = useRef(state);
  /** Has the app been shown in this tab? Then a lock keeps it mounted (inert) under the PIN screen. */
  const [shown, setShown] = useState(false);
  if ((state === 'paired' || state === 'unlocked') && !shown) setShown(true); // adjust state while rendering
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
    const here = `${window.location.pathname}${window.location.search}`;
    if (leaving.current === 'pair') {
      router.replace(pairHref(here));
      return;
    }
    if (leaving.current) {
      router.replace(pairHref(null, leaving.current));
      return;
    }
    router.replace(pairHref(here, prevState.current === 'locked' ? 'forgotten' : hadToken.current ? 'expired' : undefined));
  }, [state, router]);
  // runs after the redirect effect above, so that one still sees the previous state
  useEffect(() => {
    prevState.current = state;
  }, [state]);

  if (state === 'unknown' && check.isError) return <Unreachable onRetry={() => void check.refetch()} retrying={check.isFetching} />;
  const onUsePairingCode = () => {
    leaving.current = 'pair';
  };
  const locked = state === 'locked';
  // locked before anything was shown in this tab (e.g. the browser was reopened): only the PIN screen
  if (locked && !shown) return <UnlockScreen onUsePairingCode={onUsePairingCode} />;
  if (!locked && state !== 'paired' && state !== 'unlocked') {
    return <FullPageSpinner label={state === 'unpaired' ? 'Opening the pairing page…' : 'Connecting to your phone…'} />;
  }

  // Same tree whether locked or not, so locking never unmounts the page (a half-filled form survives).
  return (
    <>
      <PairedChrome
        locked={locked}
        onLeave={(reason) => {
          leaving.current = reason;
        }}
      >
        {children}
      </PairedChrome>
      {locked ? <UnlockScreen onUsePairingCode={onUsePairingCode} /> : null}
    </>
  );
}
