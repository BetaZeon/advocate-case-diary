'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Archive,
  BarChart3,
  Bell,
  Briefcase,
  Building2,
  FileClock,
  FileSignature,
  FolderOpen,
  LayoutDashboard,
  Mail,
  Plus,
  Scale,
  Send,
  Settings,
  Stamp,
} from 'lucide-react';
import type { DashboardData } from '@cms/shared';
import { useDashboard } from '@cms/api';
import { cn } from '@/lib/utils';
import { normalizePath } from '@/lib/routes';

type CountKey = keyof DashboardData['counts'];
type NavItem = { href: string; label: string; icon: React.ComponentType<{ className?: string }>; count?: CountKey };

export const NAV_GROUPS: { heading: string; items: NavItem[] }[] = [
  {
    heading: 'Main',
    items: [
      { href: '/dashboard/', label: 'Dashboard', icon: LayoutDashboard },
      { href: '/cases/', label: 'All Cases', icon: FolderOpen, count: 'total' },
      { href: '/cases/new/', label: 'Add new case', icon: Plus },
    ],
  },
  {
    heading: 'Work to do',
    items: [
      { href: '/queues/my_allocated/', label: 'My Allocated Cases', icon: Briefcase, count: 'my_allocated' },
      { href: '/queues/vakalatnama_pending/', label: 'Vakalatnama Pending', icon: FileSignature, count: 'vakalatnama_pending' },
      { href: '/queues/jawabdawa_to_send/', label: 'Jawabdawa To Be Sent', icon: Send, count: 'jawabdawa_to_send' },
      { href: '/queues/jawabdawa_pending/', label: 'Jawabdawa Pending', icon: FileClock, count: 'jawabdawa_pending' },
      { href: '/email/', label: 'Email reminders', icon: Mail },
      { href: '/queues/registration_pending/', label: 'Registration Pending', icon: Stamp, count: 'registration_pending' },
      { href: '/queues/archived/', label: 'Archived / Closed', icon: Archive, count: 'archived' },
    ],
  },
  {
    heading: 'Office',
    items: [
      { href: '/companies/', label: 'Companies', icon: Building2 },
      { href: '/reports/', label: 'Reports', icon: BarChart3 },
      { href: '/notifications/', label: 'Reminders', icon: Bell, count: 'unread_notifications' },
      { href: '/settings/', label: 'Settings', icon: Settings },
    ],
  },
];
export const NAV_ITEMS = NAV_GROUPS.flatMap((g) => g.items);

function isActive(rawPathname: string, rawHref: string): boolean {
  const pathname = normalizePath(rawPathname);
  const href = normalizePath(rawHref);
  if (href === '/cases') return pathname === '/cases' || (pathname.startsWith('/cases/') && !pathname.startsWith('/cases/new'));
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function SidebarNav({ onNavigate, footer }: { onNavigate?: () => void; footer?: React.ReactNode }) {
  const pathname = usePathname();
  const { data } = useDashboard();
  return (
    <div className="flex h-full flex-col border-r bg-white text-foreground">
      <Link href="/dashboard/" onClick={onNavigate} className="flex min-h-16 shrink-0 items-center gap-2.5 border-b px-5 text-foreground">
        <Scale className="size-7 text-primary" aria-hidden />
        <span className="text-lg font-bold leading-tight">Advocate Case Diary</span>
      </Link>
      <nav aria-label="Main" className="flex-1 overflow-y-auto px-3 py-3">
        {NAV_GROUPS.map((g) => (
          <div key={g.heading} className="mb-3 last:mb-0">
            <h2 className="mb-1.5 px-3 text-sm font-bold uppercase tracking-wide text-muted-foreground">{g.heading}</h2>
            <ul className="flex flex-col gap-1">
              {g.items.map((item) => {
                const active = isActive(pathname, item.href);
                const count = item.count && data ? data.counts[item.count] : undefined;
                const Icon = item.icon;
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={onNavigate}
                      aria-current={active ? 'page' : undefined}
                      className={cn(
                        'relative flex min-h-11 items-center gap-3 rounded-lg px-3 py-2 text-base font-medium text-text-secondary transition-colors hover:bg-muted hover:text-foreground',
                        active && 'bg-primary-soft font-semibold text-primary before:absolute before:inset-y-1.5 before:left-0 before:w-1 before:rounded-full before:bg-primary hover:bg-primary-soft hover:text-primary',
                      )}
                    >
                      <Icon className="size-5 shrink-0" />
                      <span className="flex-1 leading-snug">{item.label}</span>
                      {count !== undefined ? (
                        <span
                          data-testid={`nav-count-${item.count}`}
                          className={cn(
                            'min-w-8 rounded-full px-2 py-0.5 text-center text-sm font-bold tabular-nums',
                            item.count === 'unread_notifications' && count > 0 ? 'bg-danger text-white' : 'bg-slate-100 text-text-secondary',
                          )}
                        >
                          {count}
                        </span>
                      ) : null}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      {footer ? <div className="shrink-0 border-t p-3">{footer}</div> : null}
    </div>
  );
}
