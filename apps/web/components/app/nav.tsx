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

export const NAV_ITEMS: { href: string; label: string; icon: React.ComponentType<{ className?: string }>; count?: CountKey }[] = [
  { href: '/dashboard/', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/queues/my_allocated/', label: 'My Allocated Cases', icon: Briefcase, count: 'my_allocated' },
  { href: '/cases/', label: 'All Cases', icon: FolderOpen, count: 'total' },
  { href: '/queues/vakalatnama_pending/', label: 'Vakalatnama Pending', icon: FileSignature, count: 'vakalatnama_pending' },
  { href: '/queues/jawabdawa_pending/', label: 'Jawabdawa Pending', icon: FileClock, count: 'jawabdawa_pending' },
  { href: '/queues/jawabdawa_to_send/', label: 'Jawabdawa To Be Sent', icon: Send, count: 'jawabdawa_to_send' },
  { href: '/queues/registration_pending/', label: 'Registration Pending', icon: Stamp, count: 'registration_pending' },
  { href: '/queues/archived/', label: 'Archived / Closed', icon: Archive, count: 'archived' },
  { href: '/companies/', label: 'Companies', icon: Building2 },
  { href: '/reports/', label: 'Reports', icon: BarChart3 },
  { href: '/notifications/', label: 'Notifications', icon: Bell, count: 'unread_notifications' },
  { href: '/settings/', label: 'Settings', icon: Settings },
];

function isActive(rawPathname: string, rawHref: string): boolean {
  const pathname = normalizePath(rawPathname);
  const href = normalizePath(rawHref);
  if (href === '/cases') return pathname === '/cases' || (pathname.startsWith('/cases/') && !pathname.startsWith('/cases/new'));
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const { data } = useDashboard();
  return (
    <div className="flex h-full flex-col bg-navy-900 text-slate-200">
      <Link href="/dashboard/" onClick={onNavigate} className="flex h-14 shrink-0 items-center gap-2 border-b border-white/10 px-4 text-white">
        <Scale className="size-6" aria-hidden />
        <span className="font-semibold tracking-tight">Advocate Case Diary</span>
      </Link>
      <nav aria-label="Main" className="flex-1 overflow-y-auto px-2 py-3">
        <ul className="flex flex-col gap-0.5">
          {NAV_ITEMS.map((item) => {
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
                    'flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-white',
                    active && 'bg-white/15 font-medium text-white',
                  )}
                >
                  <Icon className="size-4 shrink-0" />
                  <span className="flex-1 truncate">{item.label}</span>
                  {count !== undefined ? (
                    <span
                      data-testid={`nav-count-${item.count}`}
                      className={cn(
                        'min-w-6 rounded-full px-1.5 py-0.5 text-center text-[11px] font-semibold tabular-nums',
                        item.count === 'unread_notifications' && count > 0 ? 'bg-amber-500 text-navy-900' : 'bg-white/15 text-slate-100',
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
      </nav>
    </div>
  );
}
