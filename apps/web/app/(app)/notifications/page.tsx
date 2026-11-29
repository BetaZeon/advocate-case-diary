'use client';
import { Suspense } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCheck, Check } from 'lucide-react';
import { toast } from 'sonner';
import { formatDateTime } from '@cms/shared';
import { useMarkAllRead, useMarkRead, useNotifications, useUnreadCount } from '@cms/api';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState, ErrorState, LoadingBlock, PageHeader } from '@/components/app/states';
import { Pagination } from '@/components/app/pagination';
import { useUrlState } from '@/lib/use-url-state';
import { cn } from '@/lib/utils';
import { caseHref } from '@/lib/routes';

function NotificationsInner() {
  const router = useRouter();
  const { params, set } = useUrlState();
  const page = Math.max(1, Number(params.get('page')) || 1);
  const unreadOnly = params.get('unread') === '1';
  const q = useNotifications({ page, pageSize: 20, unreadOnly });
  const unread = useUnreadCount();
  const markRead = useMarkRead();
  const markAll = useMarkAllRead({
    onSuccess: (n) => toast.success(`${n} notification${n === 1 ? '' : 's'} marked as read`),
    onError: (e) => toast.error(e.message),
  });

  return (
    <>
      <PageHeader
        title="Notifications"
        description={unread.data !== undefined ? `${unread.data} unread` : undefined}
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => set({ unread: unreadOnly ? null : '1' }, { resetPage: true })} aria-pressed={unreadOnly}>
              {unreadOnly ? 'Show all' : 'Unread only'}
            </Button>
            <Button size="sm" onClick={() => markAll.mutate()} disabled={markAll.isPending || !unread.data}>
              <CheckCheck /> Mark all read
            </Button>
          </>
        }
      />
      <Card className="overflow-hidden">
        {q.isLoading ? (
          <LoadingBlock rows={6} />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        ) : (q.data?.rows.length ?? 0) === 0 ? (
          <EmptyState title={unreadOnly ? 'No unread notifications' : 'No notifications yet'} />
        ) : (
          <ul className="divide-y" aria-label="Notifications">
            {q.data?.rows.map((n) => (
              <li key={n.id} className={cn('flex items-start gap-3 px-4 py-3', !n.read_at && 'bg-blue-50/50')}>
                <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', n.read_at ? 'bg-transparent' : 'bg-primary')} aria-hidden />
                <button
                  type="button"
                  className="min-w-0 flex-1 text-left disabled:cursor-default"
                  disabled={!n.case_id}
                  onClick={() => {
                    if (!n.read_at) markRead.mutate(n.id);
                    if (n.case_id) router.push(caseHref(n.case_id));
                  }}
                >
                  <span className={cn('block text-sm', !n.read_at ? 'font-semibold text-slate-900' : 'text-slate-700')}>{n.title}</span>
                  {n.body ? <span className="block text-sm text-muted-foreground">{n.body}</span> : null}
                  <span className="text-xs text-slate-400">{formatDateTime(n.created_at)}</span>
                </button>
                {!n.read_at ? (
                  <Button variant="ghost" size="sm" onClick={() => markRead.mutate(n.id)} aria-label={`Mark “${n.title}” as read`}>
                    <Check /> Mark read
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {q.data && q.data.total > 0 ? (
          <Pagination page={q.data.page} pageCount={q.data.pageCount} total={q.data.total} pageSize={q.data.pageSize} onPage={(p) => set({ page: p > 1 ? p : null })} />
        ) : null}
      </Card>
    </>
  );
}

export default function NotificationsPage() {
  return (
    <Suspense fallback={<LoadingBlock rows={6} />}>
      <NotificationsInner />
    </Suspense>
  );
}
