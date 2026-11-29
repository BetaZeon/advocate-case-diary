'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Bell, CheckCheck } from 'lucide-react';
import { toast } from 'sonner';
import { useMarkAllRead, useMarkRead, useNotifications, useRealtimeNotifications, useUnreadCount } from '@cms/api';
import { formatDateTime } from '@cms/shared';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';

export function NotificationBell({ userId }: { userId: string | null }) {
  const router = useRouter();
  const unread = useUnreadCount({ refetchInterval: 60_000 });
  const list = useNotifications({ pageSize: 8 });
  const markRead = useMarkRead();
  const markAll = useMarkAllRead({ onSuccess: () => toast.success('All notifications marked as read') });
  useRealtimeNotifications(userId, (n) => toast.info(n.title, { description: n.body ?? undefined }));
  const count = unread.data ?? 0;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={`Notifications, ${count} unread`}>
          <Bell className="size-5" />
          {count > 0 ? (
            <span data-testid="bell-count" className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-red-600 px-1 text-[10px] font-bold leading-4 text-white">
              {count > 99 ? '99+' : count}
            </span>
          ) : null}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 p-0">
        <div className="flex items-center justify-between px-3 py-2">
          <DropdownMenuLabel className="p-0 text-sm text-slate-900">Notifications</DropdownMenuLabel>
          <Button variant="ghost" size="sm" disabled={count === 0 || markAll.isPending} onClick={() => markAll.mutate()}>
            <CheckCheck /> Mark all read
          </Button>
        </div>
        <DropdownMenuSeparator className="m-0" />
        <div className="max-h-96 overflow-y-auto p-1">
          {list.isLoading ? <p className="p-3 text-sm text-muted-foreground">Loading…</p> : null}
          {list.data && list.data.rows.length === 0 ? <p className="p-3 text-sm text-muted-foreground">No notifications yet.</p> : null}
          {list.data?.rows.map((n) => (
            <DropdownMenuItem
              key={n.id}
              className={cn('flex-col items-start gap-0.5', !n.read_at && 'bg-blue-50/60')}
              onSelect={() => {
                if (!n.read_at) markRead.mutate(n.id);
                if (n.case_id) router.push(`/cases/${n.case_id}`);
              }}
            >
              <span className="flex w-full items-center gap-2 font-medium">
                {!n.read_at ? <span className="size-2 shrink-0 rounded-full bg-primary" aria-label="Unread" /> : null}
                <span className="line-clamp-1">{n.title}</span>
              </span>
              {n.body ? <span className="line-clamp-2 text-xs text-muted-foreground">{n.body}</span> : null}
              <span className="text-[11px] text-slate-400">{formatDateTime(n.created_at)}</span>
            </DropdownMenuItem>
          ))}
        </div>
        <DropdownMenuSeparator className="m-0" />
        <DropdownMenuItem asChild className="justify-center py-2 text-primary">
          <Link href="/notifications">View all notifications</Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
