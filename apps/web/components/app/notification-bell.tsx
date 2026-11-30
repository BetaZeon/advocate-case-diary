'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Bell, CheckCheck } from 'lucide-react';
import { toast } from 'sonner';
import { useMarkAllRead, useMarkRead, useNotifications, useUnreadCount } from '@cms/api';
import { useEffect, useRef } from 'react';
import { formatDateTime } from '@cms/shared';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import { caseHref } from '@/lib/routes';

/**
 * Bell with unread count. Refreshed by useLiveUpdates (long-poll /api/changes invalidates every query) with a slow
 * poll as a fallback. New unread notifications that arrive while the page is open are announced with a toast.
 */
export function NotificationBell() {
  const router = useRouter();
  const unread = useUnreadCount({ refetchInterval: 60_000 });
  const list = useNotifications({ pageSize: 8 }, { refetchInterval: 60_000 });
  const markRead = useMarkRead();
  const markAll = useMarkAllRead({ onSuccess: () => toast.success('All reminders marked as read') });
  const count = unread.data ?? 0;

  // toast notifications that are newer than the newest one seen on first load
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    const rows = list.data?.rows;
    if (!rows) return;
    if (seen.current === null) {
      seen.current = new Set(rows.map((n) => n.id));
      return;
    }
    for (const n of [...rows].reverse()) {
      if (seen.current.has(n.id)) continue;
      seen.current.add(n.id);
      if (!n.read_at) toast.info(n.title, { description: n.body ?? undefined });
    }
  }, [list.data]);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className="relative px-3" aria-label={`Reminders, ${count} unread`}>
          <Bell />
          <span className="hidden md:inline">Reminders</span>
          {count > 0 ? (
            <span data-testid="bell-count" className="min-w-6 rounded-full bg-danger px-1.5 text-sm font-bold leading-6 text-white tabular-nums">
              {count > 99 ? '99+' : count}
            </span>
          ) : null}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[22rem] max-w-[92vw] p-0">
        <div className="flex items-center justify-between px-3 py-2">
          <DropdownMenuLabel className="p-0 text-lg font-bold text-foreground">Reminders</DropdownMenuLabel>
          <Button variant="ghost" size="sm" disabled={count === 0 || markAll.isPending} onClick={() => markAll.mutate()}>
            <CheckCheck /> Mark all read
          </Button>
        </div>
        <DropdownMenuSeparator className="m-0" />
        <div className="max-h-96 overflow-y-auto p-1">
          {list.isLoading ? <p className="p-3 text-sm text-muted-foreground">Loading…</p> : null}
          {list.data && list.data.rows.length === 0 ? <p className="p-3 text-sm text-muted-foreground">No reminders yet.</p> : null}
          {list.data?.rows.map((n) => (
            <DropdownMenuItem
              key={n.id}
              className={cn('flex-col items-start gap-0.5', !n.read_at && 'bg-primary-soft')}
              onSelect={() => {
                if (!n.read_at) markRead.mutate(n.id);
                if (n.case_id) router.push(caseHref(n.case_id));
              }}
            >
              <span className="flex w-full items-center gap-2 font-medium">
                {!n.read_at ? <span className="size-2 shrink-0 rounded-full bg-primary" aria-label="Unread" /> : null}
                <span className="line-clamp-1">{n.title}</span>
              </span>
              {n.body ? <span className="line-clamp-2 text-sm text-text-secondary">{n.body}</span> : null}
              <span className="text-sm text-muted-foreground">{formatDateTime(n.created_at)}</span>
            </DropdownMenuItem>
          ))}
        </div>
        <DropdownMenuSeparator className="m-0" />
        <DropdownMenuItem asChild className="justify-center py-2 text-primary">
          <Link href="/notifications/">See all reminders</Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
